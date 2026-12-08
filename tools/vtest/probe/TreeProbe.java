import java.io.*;
import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.Executor;
import java.util.function.Function;
import java.util.function.Predicate;
import net.minecraft.SharedConstants;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.*;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.packs.PackType;
import net.minecraft.server.packs.repository.*;
import net.minecraft.server.packs.resources.*;
import net.minecraft.tags.TagLoader;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.WorldGenLevel;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.feature.Feature;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.ticks.BlackholeTickAccess;

/**
 * Tree features on a synthetic world, for tree-probe-test.mjs (which builds the same world for the port).
 *   TreeProbe <seeds> <density,…> <feature id…>
 * For every feature, density and seed 1..seeds: a fresh world (dirt below y 63, grass at 63, air above, plus "obstacles"
 * picked by a hash of the position when density != 0: about 6 in |density| positions between y 64 and 99 hold stone,
 * short grass (y 64 only), persistent oak leaves, a vine, an oak log or jungle leaves; a negative density leaves out the
 * stone and vines), the feature placed at 0 64 0 with new WorldgenRandom(new XoroshiroRandomSource(seed)). Prints
 *   == <feature> <density>
 *   seed <n> ok <placed> draws <random numbers drawn> blocks <count>, then "  x y z state" for every block written (sorted).
 * The level is a java.lang.reflect.Proxy of WorldGenLevel over a map; registries and tags come from the vanilla data pack.
 */
public class TreeProbe {
   static PrintStream out;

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

   // the obstacle hash (tree-probe-test.mjs has the same one)
   static int obstacle(int x, int y, int z, int seed, int density) {
      int h = x * 73856093 ^ y * 19349663 ^ z * 83492791 ^ seed * 0x9E3779B1;
      h ^= h >>> 13;
      h *= 0x5bd1e995;
      h ^= h >>> 15;
      int o = Integer.remainderUnsigned(h, Math.abs(density));
      return density < 0 && (o == 0 || o == 3) ? 99 : o;
   }

   static HolderLookup.Provider loadRegistries() throws Exception {
      PackRepository repo = ServerPacksSource.createVanillaTrustedRepository();
      repo.reload();
      repo.setSelected(List.of("vanilla"));
      CloseableResourceManager resources = new MultiPackResourceManager(PackType.SERVER_DATA, repo.openAllSelected());
      LayeredRegistryAccess<RegistryLayer> layers = RegistryLayer.createRegistryAccess();
      List<Registry.PendingTags<?>> staticTags = TagLoader.loadTagsForExistingRegistries(resources, layers.getLayer(RegistryLayer.STATIC));
      RegistryAccess.Frozen ctx = layers.getAccessForLoading(RegistryLayer.WORLD);
      List<HolderLookup.RegistryLookup<?>> lookups = TagLoader.buildUpdatedLookups(ctx, staticTags);
      Executor direct = Runnable::run;
      RegistryAccess.Frozen world = RegistryDataLoader.load(resources, lookups, RegistryDataLoader.WORLD_REGISTRIES, direct).join();
      for (Registry.PendingTags<?> t : staticTags) t.apply();   // block tags (logs, leaves, replaceable_by_trees…) bound
      return layers.replaceFrom(RegistryLayer.WORLD, world).compositeAccess();
   }

   public static void main(String[] args) throws Exception {
      out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16), false, "UTF-8");
      try {
         System.setOut(new PrintStream(OutputStream.nullOutputStream()));
         SharedConstants.tryDetectVersion();
         Bootstrap.bootStrap();
         HolderLookup.Provider lookup = loadRegistries();
         int seeds = Integer.parseInt(args[0]);
         int[] densities = Arrays.stream(args[1].split(",")).mapToInt(Integer::parseInt).toArray();
         BlockState grass = Blocks.GRASS_BLOCK.defaultBlockState(), dirt = Blocks.DIRT.defaultBlockState(), air = Blocks.AIR.defaultBlockState();
         BlockState[] obstacles = {
            Blocks.STONE.defaultBlockState(), Blocks.SHORT_GRASS.defaultBlockState(), Blocks.OAK_LEAVES.defaultBlockState().setValue(LeavesBlock.PERSISTENT, true),
            Blocks.VINE.defaultBlockState(), Blocks.OAK_LOG.defaultBlockState(), Blocks.JUNGLE_LEAVES.defaultBlockState()
         };
         for (int fi = 2; fi < args.length; fi++) {
            Feature feature = lookup.lookupOrThrow(Registries.FEATURE).getOrThrow(ResourceKey.create(Registries.FEATURE, Identifier.parse(args[fi]))).value();
            for (int density : densities) {
               out.println("== " + args[fi] + " " + density);
               for (int seed = 1; seed <= seeds; seed++) {
                  final int sd = seed;
                  Map<BlockPos, BlockState> written = new HashMap<>();
                  Function<BlockPos, BlockState> get = p -> {
                     BlockState s = written.get(p);
                     if (s != null) return s;
                     int y = p.getY();
                     if (y < 63) return dirt;
                     if (y == 63) return grass;
                     if (density != 0 && y < 100 && (p.getX() != 0 || p.getZ() != 0 || y > 70)) {
                        int o = obstacle(p.getX(), y, p.getZ(), sd, density);
                        if (o < obstacles.length && (o != 1 || y == 64)) return obstacles[o];
                     }
                     return air;
                  };
                  InvocationHandler handler = (proxy, m, a) -> {
                     switch (m.getName()) {
                        case "getBlockState": return get.apply((BlockPos) a[0]);
                        case "getFluidState": return get.apply((BlockPos) a[0]).getFluidState();
                        case "isStateAtPosition": return ((Predicate<BlockState>) a[1]).test(get.apply((BlockPos) a[0]));
                        case "isFluidAtPosition": return ((Predicate<FluidState>) a[1]).test(get.apply((BlockPos) a[0]).getFluidState());
                        case "setBlock": written.put(((BlockPos) a[0]).immutable(), (BlockState) a[1]); return true;
                        case "getMinY": return -64;
                        case "getHeight": if (a == null || a.length == 0) return 384; break;
                        case "getBlockEntity": if (a.length == 1) return null; break;
                        case "getBlockTicks": case "getFluidTicks": return BlackholeTickAccess.emptyLevelList();
                        case "isClientSide": return false;
                        case "getGameTime": case "nextSubTickCount": return 0L;
                        case "getRandom": return RandomSource.create(0);
                        case "hashCode": return System.identityHashCode(proxy);
                        case "equals": return proxy == a[0];
                        case "toString": return "TreeProbeLevel";
                     }
                     if (m.isDefault()) return InvocationHandler.invokeDefault(proxy, m, a);
                     throw new UnsupportedOperationException(m.toString());
                  };
                  WorldGenLevel level = (WorldGenLevel) Proxy.newProxyInstance(TreeProbe.class.getClassLoader(), new Class<?>[] { WorldGenLevel.class }, handler);
                  WorldgenRandom random = new WorldgenRandom(new XoroshiroRandomSource(seed));
                  boolean ok = feature.place(level, null, random, new BlockPos(0, 64, 0));
                  List<String> lines = new ArrayList<>();
                  for (var e : written.entrySet()) lines.add(e.getKey().getX() + " " + e.getKey().getY() + " " + e.getKey().getZ() + " " + stateName(e.getValue()));
                  Collections.sort(lines);
                  out.println("seed " + seed + " ok " + ok + " draws " + random.getCount() + " blocks " + lines.size());
                  for (String l : lines) out.println("  " + l);
               }
            }
         }
      } catch (Throwable t) {
         t.printStackTrace(out);
      }
      out.flush();
   }
}
