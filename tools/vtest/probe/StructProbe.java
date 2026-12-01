import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import com.google.gson.*;
import com.mojang.serialization.JsonOps;
import net.minecraft.SharedConstants;
import net.minecraft.core.*;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.*;
import net.minecraft.resources.*;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.packs.PackType;
import net.minecraft.server.packs.repository.*;
import net.minecraft.server.packs.resources.*;
import net.minecraft.tags.TagLoader;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.world.level.*;
import net.minecraft.world.level.biome.*;
import net.minecraft.world.level.chunk.*;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.WorldgenRandom;
import net.minecraft.world.level.levelgen.densityfunction.SamplerContext;
import net.minecraft.world.level.levelgen.structure.*;
import net.minecraft.world.level.levelgen.structure.pieces.*;
import net.minecraft.world.level.levelgen.structure.placement.*;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplateManager;
import net.minecraft.world.level.storage.LevelStorageSource;

/**
 * Structure ground truth from the game's own classes (registries + tags loaded from the vanilla data pack like WorldLoader).
 *   starts <seed> <cx0> <cz0> <cx1> <cz1>     every structure start in the chunk range: START cx cz id <json of StructureStart.createTag>
 *   height <seed> x z [x z ...]               HEIGHT x z worldSurfaceWG oceanFloorWG (getBaseHeight)
 *   biome <seed> qx qy qz [...]               BIOME qx qy qz id
 *   rings <seed>                              stronghold ring chunk positions
 * DIM=nether|end (environment): the nether / end generator (noise settings, biome source, 0..255 height) instead of the overworld.
 */
public class StructProbe {
   static PrintStream out;

   public static void main(String[] args) throws Exception {
      out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16), false, "UTF-8");
      try { realMain(args); } catch (Throwable t) { t.printStackTrace(out); out.flush(); System.exit(1); }
      out.flush();
      System.exit(0);
   }

   static RegistryAccess.Frozen access;
   static ResourceKey<Level> levelKey;   // set in realMain (Level must not initialise before Bootstrap)
   static CloseableResourceManager resources;

   static void load() throws Exception {
      PackRepository repo = ServerPacksSource.createVanillaTrustedRepository();
      repo.reload();
      repo.setSelected(List.of("vanilla"));
      resources = new MultiPackResourceManager(PackType.SERVER_DATA, repo.openAllSelected());
      LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
      List<Registry.PendingTags<?>> staticTags = TagLoader.loadTagsForExistingRegistries(resources, layers.getLayer(RegistryLayer.STATIC));
      RegistryAccess.Frozen ctx = layers.getAccessForLoading(RegistryLayer.WORLD);
      List<HolderLookup.RegistryLookup<?>> lookups = TagLoader.buildUpdatedLookups(ctx, staticTags);
      Executor ex = Runnable::run;
      RegistryAccess.Frozen world = RegistryDataLoader.load(resources, lookups, RegistryDataLoader.WORLD_REGISTRIES, ex).join();
      for (Registry.PendingTags<?> t : staticTags) t.apply();
      access = layers.replaceFrom(RegistryLayer.WORLD, world).compositeAccess();
   }

   static void realMain(String[] args) throws Exception {
      System.setOut(new PrintStream(OutputStream.nullOutputStream()));
      SharedConstants.tryDetectVersion();
      Bootstrap.bootStrap();
      load();
      String mode = args[0];
      long seed = Long.parseLong(args[1]);
      HolderLookup.RegistryLookup<NoiseGeneratorSettings> ns = access.lookupOrThrow(Registries.NOISE_SETTINGS);
      String dim = System.getenv("DIM") == null ? "overworld" : System.getenv("DIM");
      Holder<NoiseGeneratorSettings> settings = ns.getOrThrow(dim.equals("nether") ? NoiseGeneratorSettings.NETHER : dim.equals("end") ? NoiseGeneratorSettings.END : NoiseGeneratorSettings.OVERWORLD);
      BiomeSource biomeSource;
      if (dim.equals("end")) biomeSource = TheEndBiomeSource.create(access.lookupOrThrow(Registries.BIOME));
      else biomeSource = MultiNoiseBiomeSource.createFromPreset(access.lookupOrThrow(Registries.MULTI_NOISE_BIOME_SOURCE_PARAMETER_LIST)
         .getOrThrow(dim.equals("nether") ? MultiNoiseBiomeSourceParameterLists.NETHER : MultiNoiseBiomeSourceParameterLists.OVERWORLD));
      levelKey = dim.equals("nether") ? Level.NETHER : dim.equals("end") ? Level.END : Level.OVERWORLD;
      NoiseBasedChunkGenerator gen = new NoiseBasedChunkGenerator(biomeSource, settings);
      RandomState rs = RandomState.create(access.lookupOrThrow(Registries.NOISE), seed, settings.value());
      LevelHeightAccessor height = dim.equals("overworld") ? LevelHeightAccessor.create(-64, 384) : LevelHeightAccessor.create(0, 256);
      switch (mode) {
         case "starts" -> starts(seed, gen, rs, height, Integer.parseInt(args[2]), Integer.parseInt(args[3]), Integer.parseInt(args[4]), Integer.parseInt(args[5]));
         case "height" -> {
            for (int i = 2; i + 1 < args.length; i += 2) {
               int x = Integer.parseInt(args[i]), z = Integer.parseInt(args[i + 1]);
               out.println("HEIGHT " + x + " " + z + " " + gen.getBaseHeight(x, z, Heightmap.Types.WORLD_SURFACE_WG, height, rs) + " "
                  + gen.getBaseHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, height, rs));
            }
         }
         case "biome" -> {
            Climate.Sampler sampler = rs.createClimateSampler(SamplerContext.builder().enableCaches().build());
            for (int i = 2; i + 2 < args.length; i += 3) {
               int x = Integer.parseInt(args[i]), y = Integer.parseInt(args[i + 1]), z = Integer.parseInt(args[i + 2]);
               out.println("BIOME " + x + " " + y + " " + z + " " + biomeSource.createResolver(sampler).getNoiseBiome(x, y, z).unwrapKey().get().identifier());
            }
         }
         case "biomegrid" -> {
            // biomegrid <seed> qx0 qz0 qx1 qz1 qy0 qy1 out.bin : header line "palette id id ..." then u8 per (qy, qz, qx)
            int qx0 = Integer.parseInt(args[2]), qz0 = Integer.parseInt(args[3]), qx1 = Integer.parseInt(args[4]), qz1 = Integer.parseInt(args[5]);
            int qy0 = Integer.parseInt(args[6]), qy1 = Integer.parseInt(args[7]);
            BiomeResolver res = biomeSource.createResolver(rs.createClimateSampler(SamplerContext.builder().enableCaches().build()));
            List<String> pal = new ArrayList<>(); Map<String, Integer> idx = new HashMap<>();
            byte[] data = new byte[(qx1 - qx0 + 1) * (qz1 - qz0 + 1) * (qy1 - qy0 + 1)]; int i = 0;
            for (int qy = qy0; qy <= qy1; qy++) for (int qz = qz0; qz <= qz1; qz++) for (int qx = qx0; qx <= qx1; qx++) {
               String id = res.getNoiseBiome(qx, qy, qz).unwrapKey().get().identifier().toString();
               Integer k = idx.get(id); if (k == null) { k = pal.size(); pal.add(id); idx.put(id, k); }
               data[i++] = (byte)(int)k;
            }
            try (OutputStream os = new FileOutputStream(args[8])) {
               os.write(("BIOMEGRID " + qx0 + " " + qz0 + " " + qx1 + " " + qz1 + " " + qy0 + " " + qy1 + " " + String.join(" ", pal) + "\n").getBytes("UTF-8"));
               os.write(data);
            }
         }
         case "beard" -> {
            // beard <seed> <cx> <cz> <out.bin> [...]: the game's Beardifier for the chunk (starts within 8 chunks, as createReferences
            // + forStructuresInChunk select them) sampled over the chunk's 16x384x16 block volume, float32 LE in volume index order
            for (int i = 2; i + 2 < args.length; i += 3) beard(seed, gen, rs, height, Integer.parseInt(args[i]), Integer.parseInt(args[i + 1]), args[i + 2]);
         }
         case "rings" -> {
            ChunkGeneratorStructureState state = gen.createState(access.lookupOrThrow(Registries.STRUCTURE_SET), rs, seed);
            StructureSet set = access.lookupOrThrow(Registries.STRUCTURE_SET).getOrThrow(ResourceKey.create(Registries.STRUCTURE_SET, Identifier.parse("minecraft:strongholds"))).value();
            List<ChunkPos> l = state.getRingPositionsFor((ConcentricRingsStructurePlacement)set.placement());
            for (ChunkPos p : l) out.println("RING " + p.x() + " " + p.z());
         }
         default -> throw new IllegalArgumentException(mode);
      }
   }

   static void starts(long seed, NoiseBasedChunkGenerator gen, RandomState rs, LevelHeightAccessor height, int cx0, int cz0, int cx1, int cz1) throws Exception {
      HolderLookup.RegistryLookup<StructureSet> sets = access.lookupOrThrow(Registries.STRUCTURE_SET);
      ChunkGeneratorStructureState state = gen.createState(sets, rs, seed);
      Path tmp = Files.createTempDirectory("structprobe");
      LevelStorageSource.LevelStorageAccess storage = LevelStorageSource.createDefault(tmp).createAccess("probe");
      StructureTemplateManager templates = new StructureTemplateManager(resources, storage, DataFixers.getDataFixer(), net.minecraft.core.registries.BuiltInRegistries.BLOCK);
      StructurePieceSerializationContext sctx = new StructurePieceSerializationContext(resources, access, templates);
      Climate.Sampler climate = rs.createClimateSampler(SamplerContext.builder().enableCaches().build());
      for (int cx = cx0; cx <= cx1; cx++) for (int cz = cz0; cz <= cz1; cz++) {
         ChunkPos cp = new ChunkPos(cx, cz);
         for (Holder<StructureSet> setH : state.possibleStructureSets()) {
            StructureSet set = setH.value();
            if (System.getenv("SETS") != null && !setH.unwrapKey().get().identifier().toString().matches(System.getenv("SETS"))) continue;
            if (!set.placement().isStructureChunk(state, cx, cz)) continue;
            List<StructureSet.StructureSelectionEntry> options = new ArrayList<>(set.structures());
            String setId = setH.unwrapKey().get().identifier().toString();
            if (options.size() == 1) {
               emit(setId, options.get(0), gen, rs, templates, seed, cp, height, climate, sctx);
            } else {
               WorldgenRandom random = new WorldgenRandom(new LegacyRandomSource(0L));
               random.setLargeFeatureSeed(seed, cx, cz);
               int total = 0;
               for (var o : options) total += o.weight();
               while (!options.isEmpty()) {
                  int choice = random.nextInt(total), index = 0;
                  for (var o : options) { choice -= o.weight(); if (choice < 0) break; index++; }
                  var sel = options.get(index);
                  if (emit(setId, sel, gen, rs, templates, seed, cp, height, climate, sctx)) break;
                  options.remove(index);
                  total -= sel.weight();
               }
            }
         }
      }
   }

   static Map<Long, List<StructureStart>> startCache = new HashMap<>();
   static List<StructureStart> startsAt(long seed, NoiseBasedChunkGenerator gen, RandomState rs, LevelHeightAccessor height, ChunkGeneratorStructureState state,
                                        StructureTemplateManager templates, Climate.Sampler climate, int cx, int cz) {
      return startCache.computeIfAbsent(ChunkPos.pack(cx, cz), k -> {
         List<StructureStart> out = new ArrayList<>();
         ChunkPos cp = new ChunkPos(cx, cz);
         for (Holder<StructureSet> setH : state.possibleStructureSets()) {
            StructureSet set = setH.value();
            if (!set.placement().isStructureChunk(state, cx, cz)) continue;
            List<StructureSet.StructureSelectionEntry> options = new ArrayList<>(set.structures());
            WorldgenRandom random = new WorldgenRandom(new LegacyRandomSource(0L));
            random.setLargeFeatureSeed(seed, cx, cz);
            int total = 0;
            for (var o : options) total += o.weight();
            while (!options.isEmpty()) {
               int index = 0;
               if (options.size() > 1) { int choice = random.nextInt(total); for (var o : options) { choice -= o.weight(); if (choice < 0) break; index++; } }
               var sel = options.get(index);
               Structure s = sel.structure().value();
               StructureStart start = s.generate(sel.structure(), levelKey, access, gen, gen.getBiomeSource(), climate, rs, templates, seed, cp, 0, height, s.biomes()::contains);
               if (start.isValid()) { out.add(start); break; }
               options.remove(index);
               total -= sel.weight();
            }
         }
         return out;
      });
   }

   static void beard(long seed, NoiseBasedChunkGenerator gen, RandomState rs, LevelHeightAccessor height, int cx, int cz, String file) throws Exception {
      HolderLookup.RegistryLookup<StructureSet> sets = access.lookupOrThrow(Registries.STRUCTURE_SET);
      ChunkGeneratorStructureState state = gen.createState(sets, rs, seed);
      Path tmp = Files.createTempDirectory("structprobe");
      StructureTemplateManager templates = new StructureTemplateManager(resources, LevelStorageSource.createDefault(tmp).createAccess("probe"), DataFixers.getDataFixer(),
         net.minecraft.core.registries.BuiltInRegistries.BLOCK);
      Climate.Sampler climate = rs.createClimateSampler(SamplerContext.builder().enableCaches().build());
      ChunkPos chunkPos = new ChunkPos(cx, cz);
      int x0 = chunkPos.getMinBlockX(), z0 = chunkPos.getMinBlockZ();
      List<Beardifier.Rigid> rigids = new ArrayList<>();
      List<net.minecraft.world.level.levelgen.structure.pools.JigsawJunction> junctions = new ArrayList<>();
      BoundingBox any = null;
      for (int sx = cx - 8; sx <= cx + 8; sx++) for (int sz = cz - 8; sz <= cz + 8; sz++) {
         for (StructureStart start : startsAt(seed, gen, rs, height, state, templates, climate, sx, sz)) {
            if (!start.getBoundingBox().intersects(x0, z0, x0 + 15, z0 + 15)) continue;
            TerrainAdjustment adj = start.getStructure().terrainAdaptation();
            if (adj == TerrainAdjustment.NONE) continue;
            for (StructurePiece piece : start.getPieces()) {
               if (!piece.isCloseToChunk(chunkPos, 12)) continue;
               if (piece instanceof PoolElementStructurePiece pp) {
                  if (pp.getElement().getProjection() == net.minecraft.world.level.levelgen.structure.pools.StructureTemplatePool.Projection.RIGID) {
                     rigids.add(new Beardifier.Rigid(pp.getBoundingBox(), adj, pp.getGroundLevelDelta()));
                     any = any == null ? pp.getBoundingBox() : BoundingBox.encapsulating(any, pp.getBoundingBox());
                  }
                  for (var j : pp.getJunctions()) {
                     if (j.getSourceX() > x0 - 12 && j.getSourceZ() > z0 - 12 && j.getSourceX() < x0 + 15 + 12 && j.getSourceZ() < z0 + 15 + 12) {
                        junctions.add(j);
                        BoundingBox jb = new BoundingBox(new BlockPos(j.getSourceX(), j.getSourceGroundY(), j.getSourceZ()));
                        any = any == null ? jb : BoundingBox.encapsulating(any, jb);
                     }
                  }
               } else {
                  rigids.add(new Beardifier.Rigid(piece.getBoundingBox(), adj, 0));
                  any = any == null ? piece.getBoundingBox() : BoundingBox.encapsulating(any, piece.getBoundingBox());
               }
            }
         }
      }
      Beardifier b = any == null ? Beardifier.EMPTY : new Beardifier(rigids, junctions, any.inflatedBy(24));
      net.minecraft.world.level.levelgen.densityfunction.DensityVolume vol = new net.minecraft.world.level.levelgen.densityfunction.DensityVolume(16, 384, 16, x0, -64, z0);
      net.minecraft.world.level.levelgen.densityfunction.DensityBuffer buf = net.minecraft.world.level.levelgen.densityfunction.DensityBuffer.createUnpooled(vol.size());
      b.sampleVolume(SamplerContext.EMPTY_UNCACHED, buf, vol);
      java.nio.ByteBuffer bb = java.nio.ByteBuffer.allocate(vol.size() * 4).order(java.nio.ByteOrder.LITTLE_ENDIAN);
      int nonzero = 0;
      for (int i = 0; i < vol.size(); i++) { bb.putFloat(buf.get(i)); if (buf.get(i) != 0) nonzero++; }
      Files.write(Paths.get(file), bb.array());
      out.println("BEARD " + cx + " " + cz + " rigids " + rigids.size() + " junctions " + junctions.size() + " nonzero " + nonzero);
   }

   static boolean emit(String setId, StructureSet.StructureSelectionEntry sel, NoiseBasedChunkGenerator gen, RandomState rs, StructureTemplateManager templates, long seed,
                       ChunkPos cp, LevelHeightAccessor height, Climate.Sampler climate, StructurePieceSerializationContext sctx) {
      Structure s = sel.structure().value();
      StructureStart start = s.generate(sel.structure(), levelKey, access, gen, gen.getBiomeSource(), climate, rs, templates, seed, cp, 0, height, s.biomes()::contains);
      String id = sel.structure().unwrapKey().get().identifier().toString();
      if (!start.isValid()) { out.println("TRY " + cp.x() + " " + cp.z() + " " + setId + " " + id); return false; }
      CompoundTag tag = start.createTag(sctx, cp);
      JsonElement json = NbtOps.INSTANCE.convertTo(JsonOps.INSTANCE, tag);
      out.println("START " + cp.x() + " " + cp.z() + " " + id + " " + json);
      return true;
   }
}
