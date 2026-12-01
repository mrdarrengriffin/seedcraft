import java.io.*;
import java.lang.reflect.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.*;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.resources.*;
import net.minecraft.server.Bootstrap;
import net.minecraft.util.Mth;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.blending.Blender;
import net.minecraft.world.level.levelgen.densityfunction.*;
import net.minecraft.world.level.levelgen.synth.*;

/**
 * Reference-value probe for the JS worldgen port. Bootstraps the game's built-in registries (no server),
 * builds a RandomState for a seed and prints values in a line format the Node tests parse:
 *   <tag> <key...> <value>
 * Floats are printed with Float.toString / Double.toString (shortest round-trip representation).
 *
 * Usage: java Probe <mode> <seed> [args]
 *   rng <seed>                         random generator outputs
 *   noise <seed>                       per-noise layer setup, point get() and bulk addToVolume() samples
 *   df <seed> <name...>                density function point (uncached) and volume samples
 *   chunk <seed> <cx> <cz> <out.bin>   final_density volume (float32 LE) + noise-fill block codes (u8) for one chunk
 */
public class Probe {
   static HolderLookup.Provider lookup;
   static PrintStream out;

   public static void main(String[] args) throws Exception {
      out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16), false, "UTF-8");
      try {
         realMain(args);
      } catch (Throwable t) {
         t.printStackTrace(out);
         out.flush();
         System.exit(1);
      }
   }

   static void realMain(String[] args) throws Exception {
      System.setOut(new PrintStream(OutputStream.nullOutputStream()));
      SharedConstants.tryDetectVersion();
      Bootstrap.bootStrap();
      lookup = VanillaRegistries.createWorldLookup();
      String mode = args[0];
      long seed = Long.parseLong(args[1]);
      switch (mode) {
         case "rng" -> rng(seed);
         case "noise" -> noise(seed);
         case "df" -> df(seed, Arrays.copyOfRange(args, 2, args.length));
         case "chunk" -> {
            for (int i = 2; i + 2 < args.length; i += 3) chunk(seed, Integer.parseInt(args[i]), Integer.parseInt(args[i + 1]), args[i + 2]);
         }
         case "biomepoint" -> biomePoint(seed, args[2]);
         default -> throw new IllegalArgumentException(mode);
      }
      out.flush();
   }

   static String f(float v) { return Float.toString(v); }
   static String d(double v) { return Double.toString(v); }

   static void rng(long seed) {
      XoroshiroRandomSource x = new XoroshiroRandomSource(seed);
      for (int i = 0; i < 4; i++) out.println("xo.nextLong " + i + " " + x.nextLong());
      for (int i = 0; i < 4; i++) out.println("xo.nextInt256 " + i + " " + x.nextInt(256));
      for (int i = 0; i < 4; i++) out.println("xo.nextInt1000 " + i + " " + x.nextInt(1000));
      for (int i = 0; i < 4; i++) out.println("xo.nextDouble " + i + " " + d(x.nextDouble()));
      for (int i = 0; i < 4; i++) out.println("xo.nextFloat " + i + " " + f(x.nextFloat()));
      PositionalRandomFactory pf = new XoroshiroRandomSource(seed).forkPositional();
      out.println("xo.pos.terrain.nextLong 0 " + pf.fromHashOf("minecraft:terrain").nextLong());
      out.println("xo.pos.at 0 " + pf.at(12, -34, 56).nextLong());
      out.println("xo.pos.fork.at 0 " + pf.fromHashOf("minecraft:aquifer").forkPositional().at(-3, 4, -7).nextInt(10));
      RandomSupport.Seed128bit h = RandomSupport.seedFromHashOf("octave_-9");
      out.println("md5 octave_-9 " + h.seedLo() + " " + h.seedHi());
      out.println("mth.getSeed 0 " + Mth.getSeed(123456, -64, -987654));
      out.println("mth.getSeed 1 " + Mth.getSeed(-5, 300, 7));
      LegacyRandomSource l = new LegacyRandomSource(seed);
      for (int i = 0; i < 4; i++) out.println("lg.nextInt " + i + " " + l.nextInt());
      for (int i = 0; i < 4; i++) out.println("lg.nextInt100 " + i + " " + l.nextInt(100));
      for (int i = 0; i < 4; i++) out.println("lg.nextInt64 " + i + " " + l.nextInt(64));
      for (int i = 0; i < 4; i++) out.println("lg.nextLong " + i + " " + l.nextLong());
      for (int i = 0; i < 4; i++) out.println("lg.nextDouble " + i + " " + d(l.nextDouble()));
      for (int i = 0; i < 4; i++) out.println("lg.nextFloat " + i + " " + f(l.nextFloat()));
      out.println("lg.pos.at 0 " + new LegacyRandomSource(seed).forkPositional().at(1, 2, 3).nextLong());
   }

   static RandomState randomState(long seed) {
      NoiseGeneratorSettings settings = lookup.lookupOrThrow(Registries.NOISE_SETTINGS).getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
      return RandomState.create(lookup.lookupOrThrow(Registries.NOISE), seed, settings);
   }

   static Object field(Object o, Class<?> c, String name) throws Exception {
      Field fl = c.getDeclaredField(name);
      fl.setAccessible(true);
      return fl.get(o);
   }

   static final double[][] POINTS = {
      {0, 0, 0}, {0.5, 0.25, 0.125}, {123.456, -45.5, 678.9}, {-1000.25, 70, 2000.75}, {12345.6, 200.2, -54321.1},
      {-0.001, 63.999, 1e-9}, {3e6, -60, -2.5e6}, {-17.3, 13.7, 99.1}
   };

   static void noise(long seed) throws Exception {
      RandomState rs = randomState(seed);
      Field layersF = NoiseStack.class.getDeclaredField("layers");
      layersF.setAccessible(true);
      List<String> names = new ArrayList<>();
      lookup.lookupOrThrow(Registries.NOISE).listElementIds().forEach(k -> names.add(k.identifier().getPath()));
      Collections.sort(names);
      for (String name : names) {
         if (name.startsWith("nether/")) continue;
         Noise n = rs.getOrCreateNoise(ResourceKey.create(Registries.NOISE, Identifier.withDefaultNamespace(name)));
         Object[] layers = (Object[])layersF.get(n);
         out.println("noise.layers " + name + " " + layers.length);
         for (int i = 0; i < layers.length; i++) {
            Object L = layers[i];
            Method mf = L.getClass().getDeclaredMethod("frequency"); mf.setAccessible(true);
            Method ma = L.getClass().getDeclaredMethod("amplitude"); ma.setAccessible(true);
            Method mn = L.getClass().getDeclaredMethod("noise"); mn.setAccessible(true);
            PerlinNoise p = (PerlinNoise)mn.invoke(L);
            out.println("noise.layer " + name + " " + i + " " + d((double)mf.invoke(L)) + " " + f((float)ma.invoke(L)) + " "
               + d((double)field(p, GradientNoise.class, "offsetX")) + " " + d((double)field(p, GradientNoise.class, "offsetY")) + " "
               + d((double)field(p, GradientNoise.class, "offsetZ")) + " " + (((byte[])field(p, GradientNoise.class, "perms"))[0] & 255));
         }
         for (int i = 0; i < POINTS.length; i++) {
            double[] q = POINTS[i];
            out.println("noise.get " + name + " " + i + " " + f(n.get(q[0], q[1], q[2])));
         }
         DensityVolume vol = new DensityVolume(3, 5, 2, -37, -64, 1001, 4, 8, 4);
         DensityBuffer buf = DensityBuffer.createUnpooled(vol.size());
         buf.fill(0);
         n.addToVolume(buf, vol, 1.0, 0.5, 1.0F);
         for (int i = 0; i < vol.size(); i++) out.println("noise.vol " + name + " " + i + " " + f(buf.get(i)));
      }
   }

   static void df(long seed, String[] names) throws Exception {
      RandomState rs = randomState(seed);
      HolderGetter<DensityFunction> reg = lookup.lookupOrThrow(Registries.DENSITY_FUNCTION);
      int[][] pts = {{0, 0, 0}, {13, 64, -7}, {-1000, 70, 2000}, {12345, 200, -54321}, {5, -60, 5}, {-17, 13, 99}, {1024, 100, 1024}, {-333, -20, 777}, {100, 320, -100}, {8, 0, 8}};
      for (String name : names) {
         DensityFunction fn;
         if (name.startsWith("noise_settings:")) {
            NoiseGeneratorSettings s = lookup.lookupOrThrow(Registries.NOISE_SETTINGS).getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
            String part = name.substring(15);
            fn = switch (part) {
               case "barrier" -> s.aquifers().get().barrierNoise();
               case "fluid_level_floodedness" -> s.aquifers().get().fluidLevelFloodednessNoise();
               case "fluid_level_spread" -> s.aquifers().get().fluidLevelSpreadNoise();
               case "lava" -> s.aquifers().get().lavaNoise();
               case "exclusion" -> s.aquifers().get().exclusion();
               case "surface_level" -> s.aquifers().get().surfaceLevel();
               default -> throw new IllegalArgumentException(part);
            };
         } else {
            fn = reg.getOrThrow(ResourceKey.create(Registries.DENSITY_FUNCTION, Identifier.parse(name))).value();
         }
         DensitySampler sampler = rs.getSampler(fn);
         for (int i = 0; i < pts.length; i++) {
            out.println("df.point " + name + " " + i + " " + f(sampler.sampleValue(SamplerContext.EMPTY_UNCACHED, pts[i][0], pts[i][1], pts[i][2])));
         }
         DensityVolume[] vols = {new DensityVolume(3, 4, 2, -37, -64, 1001, 4, 8, 4), new DensityVolume(2, 3, 2, 30, 61, -5, 1, 1, 1), new DensityVolume(5, 1, 5, -16, 0, 32, 4, 1, 4)};
         for (int v = 0; v < vols.length; v++) {
            DensityVolume vol = vols[v];
            DensityBuffer buf = DensityBuffer.createUnpooled(vol.size());
            sampler.sampleVolume(SamplerContext.EMPTY_UNCACHED, buf, vol);
            for (int i = 0; i < vol.size(); i++) out.println("df.vol " + name + " " + v + "." + i + " " + f(buf.get(i)));
         }
      }
   }

   static void chunk(long seed, int cx, int cz, String outFile) throws Exception {
      RandomState rs = randomState(seed);
      NoiseGeneratorSettings settings = lookup.lookupOrThrow(Registries.NOISE_SETTINGS).getOrThrow(NoiseGeneratorSettings.OVERWORLD).value();
      Aquifer.FluidStatus lava = new Aquifer.FluidStatus(-54, Blocks.LAVA.defaultBlockState());
      int seaLevel = settings.seaLevel();
      Aquifer.FluidStatus sea = new Aquifer.FluidStatus(seaLevel, settings.defaultFluid());
      Aquifer.FluidPicker picker = (x, y, z) -> y < Math.min(-54, seaLevel) ? lava : sea;
      DensityVolume volume = new DensityVolume(16, 384, 16, cx * 16, -64, cz * 16);
      ByteBuffer bb = ByteBuffer.allocate(volume.size() * 5).order(ByteOrder.LITTLE_ENDIAN);
      try (NoiseChunk nc = new NoiseChunk(rs, Beardifier.EMPTY, settings, picker, Blender.empty(), volume)) {
         Aquifer aq = nc.aquifer();
         DensitySampler.Bound fd = nc.cachingSamplers().get(settings.noiseRouter().finalDensity());
         try (ScopedDensityBuffer buf = fd.sampleVolume(volume)) {
            for (int i = 0; i < volume.size(); i++) bb.putFloat(buf.get(i));
            byte[] codes = new byte[volume.size()];
            for (int z = 0; z < 16; z++) for (int x = 0; x < 16; x++) for (int y = 383; y >= 0; y--) {
               int idx = volume.indexUnchecked(x, y, z);
               BlockState st = aq.computeSubstance(volume.blockX(x), volume.blockY(y), volume.blockZ(z), buf.get(idx));
               if (st == null) st = settings.defaultBlock();
               codes[idx] = (byte)(st.isAir() ? 0 : st.is(Blocks.WATER) ? 2 : st.is(Blocks.LAVA) ? 3 : 1);
            }
            bb.put(codes);
         }
      }
      Files.write(Paths.get(outFile), bb.array());
      out.println("chunk " + cx + " " + cz + " written");
   }

   // biomepoint <seed> <file of 'qx qy qz' lines>: the point-path resolver (BiomeSource.createUncachedResolver)
   static void biomePoint(long seed, String file) throws Exception {
      RandomState rs = randomState(seed);
      var preset = lookup.lookupOrThrow(Registries.MULTI_NOISE_BIOME_SOURCE_PARAMETER_LIST)
         .getOrThrow(net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterLists.OVERWORLD);
      var source = net.minecraft.world.level.biome.MultiNoiseBiomeSource.createFromPreset(preset);
      var resolver = source.createUncachedResolver(rs);
      for (String line : Files.readAllLines(Paths.get(file))) {
         String[] p = line.trim().split(" +"); if (p.length < 3) continue;
         int qx = Integer.parseInt(p[0]), qy = Integer.parseInt(p[1]), qz = Integer.parseInt(p[2]);
         out.println("biome " + qx + " " + qy + " " + qz + " " + resolver.getNoiseBiome(qx, qy, qz).unwrapKey().get().identifier());
      }
   }
}
