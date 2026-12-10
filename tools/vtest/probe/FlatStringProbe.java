import java.io.*;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.HolderGetter;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;

/**
 * The game's own reading of Superflat strings (the Presets screen's text box), for flat-string-test.mjs to compare
 * demo/flat-string.js against. The screen is a client class: it is loaded from the client jar given as the first argument,
 * on top of the server's classes (the shared ones come from the server jar). Reads one JSON string per line on stdin and
 * prints one JSON line each: {"def": the game fell back to its default settings, "layers": [[height, block]...], "biome": id,
 * "str": the game's own string for the result (what its box shows for those settings)}. The JVM writes a logs/ folder in
 * the current directory.
 *
 * Usage: java -cp classes;<server classpath> FlatStringProbe <client.jar> < strings.jsonl
 */
public class FlatStringProbe {
   @SuppressWarnings({ "unchecked", "rawtypes" })
   public static void main(String[] args) throws Exception {
      PrintStream out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 16), false, "UTF-8");
      System.setOut(new PrintStream(OutputStream.nullOutputStream()));
      SharedConstants.tryDetectVersion();
      Bootstrap.bootStrap();
      HolderLookup.Provider lookup = VanillaRegistries.createWorldLookup();
      URLClassLoader client = new URLClassLoader(new URL[] { new File(args[0]).toURI().toURL() }, FlatStringProbe.class.getClassLoader());
      Class<?> screen = Class.forName("net.minecraft.client.gui.screens.PresetFlatWorldScreen", false, client);
      Method fromString = screen.getMethod("fromString", HolderGetter.class, HolderGetter.class, HolderGetter.class, HolderGetter.class, String.class, FlatLevelGeneratorSettings.class);
      Method save = screen.getDeclaredMethod("save", FlatLevelGeneratorSettings.class);
      save.setAccessible(true);
      HolderGetter<?> blocks = lookup.lookupOrThrow(Registries.BLOCK), biomes = lookup.lookupOrThrow(Registries.BIOME),
         sets = lookup.lookupOrThrow(Registries.STRUCTURE_SET), placed = lookup.lookupOrThrow(Registries.PLACED_FEATURE);
      BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
      for (String line; (line = in.readLine()) != null; ) {
         if (line.isEmpty()) continue;
         String text = com.google.gson.JsonParser.parseString(line).getAsString();
         // the world being made: no structure overrides, so a fall back to the default settings (which have them) shows
         FlatLevelGeneratorSettings base = new FlatLevelGeneratorSettings(Optional.empty(), FlatLevelGeneratorSettings.getDefaultBiome((HolderGetter) biomes),
            FlatLevelGeneratorSettings.createLakesList((HolderGetter) placed));
         FlatLevelGeneratorSettings s = (FlatLevelGeneratorSettings) fromString.invoke(null, blocks, biomes, sets, placed, text, base);
         StringBuilder b = new StringBuilder("{\"def\":").append(s.structureOverrides().isPresent()).append(",\"layers\":[");
         List<FlatLayerInfo> layers = s.getLayersInfo();
         for (int i = 0; i < layers.size(); i++) {
            if (i > 0) b.append(',');
            b.append('[').append(layers.get(i).getHeight()).append(",\"").append(layers.get(i).getBlockState().getBlock().builtInRegistryHolder().getRegisteredName()).append("\"]");
         }
         b.append("],\"biome\":\"").append(s.getBiome().getRegisteredName()).append("\",\"str\":");
         b.append(new com.google.gson.JsonPrimitive((String) save.invoke(null, s))).append('}');
         out.println(b);
      }
      out.flush();
   }
}
