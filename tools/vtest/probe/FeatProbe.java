import java.io.*;
import java.lang.reflect.*;
import java.util.*;
import java.util.function.Supplier;
import net.minecraft.SharedConstants;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.resources.*;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.biome.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.placement.PlacedFeature;
import net.minecraft.world.level.material.FluidState;

/**
 * Probe for the features port (tools/vtest/feature-*.mjs).
 *   blocks          one line per block state: flags used by feature code (from the game's BlockState caches)
 *   order           FeatureSorter result for the overworld biome source: "<step> <index> <placed feature id>"
 */
public class FeatProbe {
   static PrintStream out;

   public static void main(String[] args) throws Exception {
      out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16), false, "UTF-8");
      try {
         System.setOut(new PrintStream(OutputStream.nullOutputStream()));
         SharedConstants.tryDetectVersion();
         Bootstrap.bootStrap();
         switch (args[0]) {
            case "blocks" -> blocks();
            case "order" -> order();
            case "classes" -> classes();
            default -> throw new IllegalArgumentException(args[0]);
         }
      } catch (Throwable t) {
         t.printStackTrace(out);
      }
      out.flush();
   }

   static String stateName(BlockState s) {
      StringBuilder b = new StringBuilder(BuiltInRegistries.BLOCK.getKey(s.getBlock()).toString());
      List<Property<?>> props = new ArrayList<>(s.getProperties());
      if (!props.isEmpty()) {
         props.sort(Comparator.comparing(Property::getName));
         b.append('[');
         for (int i = 0; i < props.size(); i++) {
            Property p = props.get(i);
            if (i > 0) b.append(',');
            b.append(p.getName()).append('=').append(p.getName(s.getValue(p)));
         }
         b.append(']');
      }
      return b.toString();
   }

   // flags: a=air r=replaceable s=legacySolid o=solidRender c=collisionFullBlock e=blockEntity l=liquid
   // sturdy: 6 directions (D,U,N,S,W,E) x 3 support types (FULL,CENTER,RIGID) as an 18-char 0/1 string
   // fluid: type id + amount + source flag
   static void blocks() {
      var g = EmptyBlockGetter.INSTANCE;
      for (Block block : BuiltInRegistries.BLOCK) {
         for (BlockState s : block.getStateDefinition().getPossibleStates()) {
            StringBuilder f = new StringBuilder();
            if (s.isAir()) f.append('a');
            if (s.canBeReplaced()) f.append('r');
            if (s.isSolid()) f.append('s');
            if (s.isSolidRender()) f.append('o');
            if (s.isCollisionShapeFullBlock(g, BlockPos.ZERO)) f.append('c');
            if (s.hasBlockEntity()) f.append('e');
            if (s.liquid()) f.append('l');
            var cs = s.getCollisionShape(g, BlockPos.ZERO);
            if (!cs.getFaceShape(Direction.UP).isEmpty()) f.append('p');
            StringBuilder st = new StringBuilder();
            for (Direction d : Direction.values()) for (SupportType t : SupportType.values()) st.append(s.isFaceSturdy(g, BlockPos.ZERO, d, t) ? '1' : '0');
            for (Direction d : Direction.values()) st.append(Block.isFaceFull(cs, d) ? '1' : '0');
            for (Direction d : Direction.values()) st.append(Block.isShapeFullBlock(s.getFaceOcclusionShape(d)) ? '1' : '0');
            FluidState fs = s.getFluidState();
            String fluid = fs.isEmpty() ? "-" : BuiltInRegistries.FLUID.getKey(fs.getType()).getPath() + ":" + fs.getAmount() + (fs.isSource() ? "s" : "");
            out.println(stateName(s) + " " + (f.length() == 0 ? "-" : f) + " " + st + " " + fluid + " " + s.getLightEmission());
         }
      }
   }

   static void classes() {
      for (Block block : BuiltInRegistries.BLOCK) {
         StringBuilder b = new StringBuilder(BuiltInRegistries.BLOCK.getKey(block).getPath());
         for (Class<?> c = block.getClass(); c != null && c != Object.class; c = c.getSuperclass()) b.append(' ').append(c.getSimpleName());
         out.println(b);
      }
   }

   static void order() throws Exception {
      HolderLookup.Provider lookup = VanillaRegistries.createWorldLookup();
      var params = lookup.lookupOrThrow(Registries.MULTI_NOISE_BIOME_SOURCE_PARAMETER_LIST).getOrThrow(MultiNoiseBiomeSourceParameterLists.OVERWORLD);
      MultiNoiseBiomeSource src = MultiNoiseBiomeSource.createFromPreset(params);
      var settings = lookup.lookupOrThrow(Registries.NOISE_SETTINGS).getOrThrow(NoiseGeneratorSettings.OVERWORLD);
      NoiseBasedChunkGenerator gen = new NoiseBasedChunkGenerator(src, settings);
      Field fld = ChunkGenerator.class.getDeclaredField("featuresPerStep");
      fld.setAccessible(true);
      @SuppressWarnings("unchecked") List<FeatureSorter.StepFeatureData> steps = (List<FeatureSorter.StepFeatureData>)((Supplier<?>)fld.get(gen)).get();
      Map<PlacedFeature, String> names = new IdentityHashMap<>();
      lookup.lookupOrThrow(Registries.PLACED_FEATURE).listElements().forEach(h -> names.put(h.value(), h.key().identifier().toString()));
      for (int step = 0; step < steps.size(); step++) {
         List<PlacedFeature> fs = steps.get(step).features();
         for (int i = 0; i < fs.size(); i++) out.println(step + " " + i + " " + names.getOrDefault(fs.get(i), "?"));
      }
      out.println("biomes " + src.possibleBiomes().stream().map(h -> h.unwrapKey().get().identifier().toString()).reduce((a, b) -> a + "," + b).get());
   }
}
