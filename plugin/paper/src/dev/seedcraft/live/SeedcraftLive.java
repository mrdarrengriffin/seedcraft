package dev.seedcraft.live;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.bukkit.Bukkit;
import org.bukkit.ChunkSnapshot;
import org.bukkit.World;
import org.bukkit.block.Biome;
import org.bukkit.block.Block;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerBucketFillEvent;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.server.ServerCommandEvent;
import org.bukkit.Location;
import org.bukkit.command.BlockCommandSender;
import org.bukkit.block.data.BlockData;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.zip.DeflaterOutputStream;

/**
 * Seedcraft live map (GitHub issue #8, local proof of concept): a small HTTP server inside the Minecraft server that lets the
 * Seedcraft Explorer show this server's own, already generated chunks.
 *
 * Endpoints (all need "Authorization: Bearer <key>", made by /seedcraft link):
 *   GET /seedcraft/info                      version, height range, dimensions, the seed only if the config shares it
 *   GET /seedcraft/region?dim=&rx=&rz=       which chunks of a 32x32-chunk region exist (from the region file header and
 *                                            the chunks loaded now), so the map knows where to ask
 *   GET /seedcraft/chunk?dim=&x=&z=          one finished chunk's blocks and biomes, 404 if it was never generated. The body
 *                                            is a zlib-compressed NBT compound shaped like a saved chunk, holding only
 *                                            "Status" and "sections" (Y, block_states palette + data, biomes palette + data):
 *                                            no block entities, entities, player data or seed
 *   GET /seedcraft/players                   online players' name, dimension, x, y, z and yaw, if the config enables it
 *   GET /seedcraft/events                    Server-Sent Events, kept open: "players" (as above, ~5 times a second while
 *                                            anyone moves) and "blocks" ({changes: [{dim, x, y, z, state}]}, every 200 ms)
 */
public final class SeedcraftLive extends JavaPlugin {
    private HttpServer http;
    private java.util.concurrent.ExecutorService pool;
    private volatile String key;
    private final Map<String, int[]> rate = new ConcurrentHashMap<>();   // ip -> {window start (s), requests}
    private final Map<String, byte[]> cache = java.util.Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, byte[]> e) { return size() > 512; }
    });
    private final Map<String, Long> cacheTime = new ConcurrentHashMap<>();
    private Set<String> origins;
    private int rateLimit;
    private long cacheMs;

    @Override public void onEnable() {
        saveDefaultConfig();
        key = getConfig().getString("key", "");
        origins = new HashSet<>(getConfig().getStringList("allowed-origins"));
        rateLimit = getConfig().getInt("rate-limit-per-minute", 6000);
        cacheMs = getConfig().getLong("cache-seconds", 10) * 1000;
        String bind = getConfig().getString("bind", "127.0.0.1");
        int port = getConfig().getInt("port", 8796);
        try {
            http = HttpServer.create(new InetSocketAddress(bind, port), 0);
            http.createContext("/seedcraft/", this::handle);
            http.setExecutor(pool = Executors.newFixedThreadPool(4));
            http.start();
            getServer().getPluginManager().registerEvents(new Changes(), this);
            Bukkit.getScheduler().runTaskTimer(this, this::tick, 1, 1);
            getLogger().info("Seedcraft live map on http://" + bind + ":" + port + "/seedcraft/" + (key.isEmpty() ? " (nothing is served until /seedcraft link)" : ""));
        } catch (IOException e) {
            getLogger().severe("Seedcraft: couldn't open port " + port + ": " + e.getMessage());
        }
    }

    @Override public void onDisable() {
        for (Client c : clients) c.drop();
        writer.shutdownNow();
        if (http != null) http.stop(0);
        if (pool != null) pool.shutdownNow();   // (its threads would outlive a /reload)
    }

    // ---- /seedcraft link | revoke -----------------------------------------------------------------------------------------
    @Override public boolean onCommand(CommandSender sender, Command cmd, String label, String[] args) {
        if (!sender.isOp()) { sender.sendMessage("Only operators can use /seedcraft."); return true; }
        String sub = args.length > 0 ? args[0].toLowerCase() : "";
        if (sub.equals("link") || sub.equals("revoke")) {
            if (sub.equals("revoke") || key.isEmpty()) newKey();
            if (sub.equals("revoke")) sender.sendMessage("Seedcraft: new key made; old links no longer work.");
            String url = "http://localhost:" + getConfig().getInt("explorer-port", 8797) + "/server-map/#server=http://127.0.0.1:"
                + getConfig().getInt("port", 8796) + "&key=" + key;
            if (sender instanceof Player) {   // a clickable link in chat
                sender.sendMessage(net.kyori.adventure.text.Component.text("Seedcraft: ")
                    .append(net.kyori.adventure.text.Component.text("[Open the map]", net.kyori.adventure.text.format.NamedTextColor.GREEN)
                        .clickEvent(net.kyori.adventure.text.event.ClickEvent.openUrl(url))
                        .hoverEvent(net.kyori.adventure.text.event.HoverEvent.showText(net.kyori.adventure.text.Component.text("Opens this world in the Seedcraft Server map. Anyone with the link can see the map: share it with care.")))));
            } else sender.sendMessage("Seedcraft link: " + url);
            getLogger().info("Seedcraft link: " + url);
            return true;
        }
        sender.sendMessage("Usage: /seedcraft link | revoke");
        return true;
    }

    private void newKey() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        key = s.toString();
        getConfig().set("key", key);
        saveConfig();
        cache.clear();
        for (Client c : clients) c.drop();   // (old links' live streams end too)
    }

    // ---- HTTP -------------------------------------------------------------------------------------------------------------
    private void handle(HttpExchange ex) throws IOException {
        boolean keep = false;   // (the events stream stays open)
        try {
            String origin = ex.getRequestHeaders().getFirst("Origin");
            var h = ex.getResponseHeaders();
            h.set("Cross-Origin-Resource-Policy", "cross-origin");
            h.set("Vary", "Origin");
            if (origin != null && origins.contains(origin)) {
                h.set("Access-Control-Allow-Origin", origin);
                h.set("Access-Control-Allow-Headers", "Authorization");
                h.set("Access-Control-Allow-Methods", "GET, OPTIONS");
                h.set("Access-Control-Max-Age", "600");
            }
            if (ex.getRequestMethod().equals("OPTIONS")) { send(ex, 204, null, null); return; }
            if (!ex.getRequestMethod().equals("GET")) { text(ex, 405, "GET only"); return; }
            if (!allowed(ex.getRemoteAddress().getAddress().getHostAddress())) { text(ex, 429, "Too many requests"); return; }
            String k = key;
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            if (k.isEmpty() || auth == null || !MessageDigest.isEqual(auth.getBytes(StandardCharsets.UTF_8), ("Bearer " + k).getBytes(StandardCharsets.UTF_8))) {
                text(ex, 401, "A valid key is needed: ask an operator for a link (/seedcraft link)."); return;
            }
            String path = ex.getRequestURI().getPath();
            Map<String, String> q = query(ex.getRequestURI().getRawQuery());
            switch (path) {
                case "/seedcraft/info" -> json(ex, info());
                case "/seedcraft/players" -> {
                    if (!getConfig().getBoolean("players", false)) text(ex, 403, "Player positions are off on this server");
                    else json(ex, players());
                }
                case "/seedcraft/region" -> {
                    World w = world(q.get("dim"));
                    if (w == null) { text(ex, 404, "No such dimension"); return; }
                    json(ex, region(w, Integer.parseInt(q.get("rx")), Integer.parseInt(q.get("rz"))));
                }
                case "/seedcraft/chunk" -> {
                    World w = world(q.get("dim"));
                    if (w == null) { text(ex, 404, "No such dimension"); return; }
                    int x = Integer.parseInt(q.get("x")), z = Integer.parseInt(q.get("z"));
                    String ck = q.get("dim") + "," + x + "," + z;
                    byte[] body = cached(ck);
                    if (body == null) {
                        ChunkSnapshot snap = snapshot(w, x, z);
                        if (snap == null) { text(ex, 404, "Not generated"); return; }
                        body = encode(snap, w.getMinHeight(), w.getMaxHeight());
                        cache.put(ck, body); cacheTime.put(ck, System.currentTimeMillis());
                    }
                    send(ex, 200, "application/octet-stream", body);
                }
                case "/seedcraft/events" -> {
                    h.set("Content-Type", "text/event-stream");
                    h.set("Cache-Control", "no-store");
                    ex.sendResponseHeaders(200, 0);
                    keep = true;
                    Client c = new Client(ex);
                    clients.add(c);
                    String p = lastPlayers;
                    c.write(": connected\n\n" + (p != null ? "event: players\ndata: " + p + "\n\n" : ""));
                }
                default -> text(ex, 404, "Not found");
            }
        } catch (NumberFormatException | NullPointerException e) {
            text(ex, 400, "Bad request");
        } catch (Exception e) {
            getLogger().warning("Seedcraft: " + e);
            text(ex, 500, "Server error");
        } finally {
            if (!keep) ex.close();
        }
    }

    // ---- live events: Server-Sent Events, players ~5 times a second while they move, changed blocks every 200 ms ----------------
    private final class Client {
        final HttpExchange ex; final OutputStream out;
        Client(HttpExchange ex) { this.ex = ex; this.out = ex.getResponseBody(); }
        void write(String s) {
            writer.execute(() -> {
                try { out.write(s.getBytes(StandardCharsets.UTF_8)); out.flush(); }
                catch (IOException e) { drop(); }
            });
        }
        void drop() { if (clients.remove(this)) try { ex.close(); } catch (Exception ignored) { } }
    }
    private final List<Client> clients = new java.util.concurrent.CopyOnWriteArrayList<>();
    private final java.util.concurrent.ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Set<Block> changed = new java.util.LinkedHashSet<>();   // (main thread only)
    private volatile String lastPlayers;
    private int ticks;

    private void mark(Block b) { if (changed.size() < 8192) changed.add(b); }
    private static final java.util.regex.Pattern AREA_CMD = java.util.regex.Pattern.compile("(?:^|\\s|/)(?:minecraft:)?(fill|setblock|clone)\\s+(.*)$");
    private static final java.util.regex.Pattern IN_DIM = java.util.regex.Pattern.compile("\\bin\\s+(?:minecraft:)?(overworld|the_nether|the_end)\\b");
    /** The chunks a /fill, /setblock or /clone covers (its destination for /clone), marked a tick after it runs. */
    private void commandChanged(String cmd, Location at) {
        if (cmd == null || at == null || at.getWorld() == null) return;
        var m = AREA_CMD.matcher(cmd.trim());
        if (!m.find()) return;
        String[] a = m.group(2).trim().split("\\s+");
        World w = at.getWorld();
        var d = IN_DIM.matcher(cmd);
        if (d.find()) { World.Environment env = switch (d.group(1)) { case "the_nether" -> World.Environment.NETHER; case "the_end" -> World.Environment.THE_END; default -> World.Environment.NORMAL; };
            for (World x : Bukkit.getWorlds()) if (x.getEnvironment() == env) { w = x; break; } }
        double[] o = {at.getX(), at.getY(), at.getZ()};
        int[] box;
        try {
            switch (m.group(1)) {
                case "setblock" -> { int[] p = coords(a, 0, o); box = new int[]{p[0], p[1], p[2], p[0], p[1], p[2]}; }
                case "fill" -> { int[] p = coords(a, 0, o), q = coords(a, 3, o); box = new int[]{p[0], p[1], p[2], q[0], q[1], q[2]}; }
                default -> {   // clone: the destination corner plus the source box's size
                    int[] p = coords(a, 0, o), q = coords(a, 3, o), t = coords(a, 6, o);
                    box = new int[]{t[0], t[1], t[2], t[0] + Math.abs(q[0] - p[0]), t[1] + Math.abs(q[1] - p[1]), t[2] + Math.abs(q[2] - p[2])};
                }
            }
        } catch (RuntimeException bad) { return; }   // local (^) or unreadable coordinates: left to the next reload
        final World world = w; final int[] b = box;
        int x0 = Math.min(b[0], b[3]) >> 4, x1 = Math.max(b[0], b[3]) >> 4, z0 = Math.min(b[2], b[5]) >> 4, z1 = Math.max(b[2], b[5]) >> 4;
        if ((long) (x1 - x0 + 1) * (z1 - z0 + 1) > 1024) return;   // (far bigger than /fill allows)
        int y = Math.max(world.getMinHeight(), Math.min(world.getMaxHeight() - 1, Math.min(b[1], b[4])));
        Bukkit.getScheduler().runTask(this, () -> {   // after the command: one block per chunk is enough, the page re-fetches the chunk
            for (int cx = x0; cx <= x1; cx++) for (int cz = z0; cz <= z1; cz++) mark(world.getBlockAt(cx << 4, y, cz << 4));
        });
    }
    /** Three coordinates from args[i…], absolute or relative (~) to the sender; local (^) ones aren't handled. */
    private static int[] coords(String[] a, int i, double[] o) {
        int[] out = new int[3];
        for (int k = 0; k < 3; k++) {
            String t = a[i + k];
            if (t.startsWith("^")) throw new IllegalArgumentException();
            double v = t.startsWith("~") ? o[k] + (t.length() > 1 ? Double.parseDouble(t.substring(1)) : 0) : Double.parseDouble(t);
            out[k] = (int) Math.floor(v);
        }
        return out;
    }
    private final Set<String> swung = new java.util.LinkedHashSet<>();   // (main thread only)
    private void tick() {
        ticks++;
        // players: every 2 ticks (10 a second) while anyone moves, nothing while nobody does; stamped with the server's time (ms),
        // which the page interpolates on (arrival times are uneven)
        if (ticks % 2 == 0 && !clients.isEmpty() && getConfig().getBoolean("players", false)) {
            String p = playersJson();
            // (and once a second unchanged: the page knows a player who stopped has stopped, and its clock stays fresh)
            if (!p.equals(lastPlayers) || ticks % 20 == 0) { lastPlayers = p; broadcast("players", "{\"t\":" + System.currentTimeMillis() + "," + p.substring(1)); }
            // arm swings since the last update (hitting, using, placing, breaking): the page swings the model's arm
            if (!swung.isEmpty()) {
                StringBuilder s = new StringBuilder("{\"t\":").append(System.currentTimeMillis()).append(",\"names\":[");
                boolean first = true;
                for (String n : swung) { s.append(first ? "" : ",").append(str(n)); first = false; }
                swung.clear();
                broadcast("swing", s.append("]}").toString());
            }
        }
        if (ticks % 4 == 0 && !changed.isEmpty()) {
            StringBuilder s = new StringBuilder("{\"changes\":[");
            boolean first = true;
            for (Block b : changed) {
                String dim = dimOf(b.getWorld());
                String ck = dim + "," + (b.getX() >> 4) + "," + (b.getZ() >> 4);
                cache.remove(ck); cacheTime.remove(ck);
                s.append(first ? "" : ",").append("{\"dim\":").append(str(dim)).append(",\"x\":").append(b.getX()).append(",\"y\":").append(b.getY())
                    .append(",\"z\":").append(b.getZ()).append(",\"state\":").append(str(b.getBlockData().getAsString())).append('}');
                first = false;
            }
            changed.clear();
            broadcast("blocks", s.append("]}").toString());
        }
        if (ticks % 300 == 0) for (Client c : clients) c.write(": ping\n\n");   // (finds closed connections)
    }
    private void broadcast(String type, String json) {
        if (clients.isEmpty()) return;
        String msg = "event: " + type + "\ndata: " + json + "\n\n";
        for (Client c : clients) c.write(msg);
    }

    private final class Changes implements Listener {
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockPlaceEvent e) { mark(e.getBlockPlaced()); swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockBreakEvent e) { mark(e.getBlock()); swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(org.bukkit.event.player.PlayerAnimationEvent e) { swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockExplodeEvent e) { mark(e.getBlock()); e.blockList().forEach(SeedcraftLive.this::mark); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(EntityExplodeEvent e) { e.blockList().forEach(SeedcraftLive.this::mark); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFromToEvent e) { mark(e.getToBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFormEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFadeEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockBurnEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(PlayerBucketEmptyEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(PlayerBucketFillEvent e) { mark(e.getBlock()); }
        // commands fire no block events: /fill, /setblock and /clone (typed, from the console or a command block, also after
        // "execute … run") are read for their area, and the chunks it covers are re-sent a tick later, once the command has run
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(PlayerCommandPreprocessEvent e) {
            commandChanged(e.getMessage(), e.getPlayer().getLocation());
        }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(ServerCommandEvent e) {
            Location at = e.getSender() instanceof BlockCommandSender b ? b.getBlock().getLocation()
                : e.getSender() instanceof Player p ? p.getLocation() : Bukkit.getWorlds().get(0).getSpawnLocation();
            commandChanged(e.getCommand(), at);
        }
        // (RCON's commands are an event of their own: a ServerCommandEvent listener doesn't hear them)
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(org.bukkit.event.server.RemoteServerCommandEvent e) {
            commandChanged(e.getCommand(), Bukkit.getWorlds().get(0).getSpawnLocation());
        }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockPistonExtendEvent e) {
            mark(e.getBlock()); mark(e.getBlock().getRelative(e.getDirection()));
            for (Block b : e.getBlocks()) { mark(b); mark(b.getRelative(e.getDirection())); }
        }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockPistonRetractEvent e) {
            mark(e.getBlock()); mark(e.getBlock().getRelative(e.getDirection().getOppositeFace()));
            for (Block b : e.getBlocks()) { mark(b); mark(b.getRelative(e.getDirection())); }
        }
    }

    private boolean allowed(String ip) {
        long now = System.currentTimeMillis() / 60000;
        int[] r = rate.computeIfAbsent(ip, i -> new int[]{(int) now, 0});
        synchronized (r) {
            if (r[0] != (int) now) { r[0] = (int) now; r[1] = 0; }
            return ++r[1] <= rateLimit;
        }
    }

    private byte[] cached(String k) {
        Long t = cacheTime.get(k);
        if (t == null || System.currentTimeMillis() - t > cacheMs) return null;
        return cache.get(k);
    }

    // ---- data -------------------------------------------------------------------------------------------------------------
    private static String dimOf(World w) {
        return switch (w.getEnvironment()) { case NETHER -> "nether"; case THE_END -> "end"; default -> "overworld"; };
    }
    private World world(String dim) {
        if (dim == null) return null;
        for (World w : Bukkit.getWorlds()) if (dimOf(w).equals(dim)) return w;
        return null;
    }
    private <T> T sync(java.util.concurrent.Callable<T> c) throws Exception {
        return Bukkit.getScheduler().callSyncMethod(this, c).get(10, TimeUnit.SECONDS);
    }

    private String info() throws Exception {
        return sync(() -> {
            World main = Bukkit.getWorlds().get(0);
            StringBuilder s = new StringBuilder("{\"version\":").append(str(Bukkit.getMinecraftVersion()))
                .append(",\"minY\":").append(main.getMinHeight()).append(",\"maxY\":").append(main.getMaxHeight())
                .append(",\"dimensions\":[");
            List<String> seen = new ArrayList<>();
            for (World w : Bukkit.getWorlds()) { String d = dimOf(w); if (!seen.contains(d)) seen.add(d); }
            for (int i = 0; i < seen.size(); i++) s.append(i > 0 ? "," : "").append(str(seen.get(i)));
            boolean share = getConfig().getBoolean("share-seed", false);
            s.append("],\"seedShared\":").append(share);
            if (share) s.append(",\"seed\":").append(str(Long.toString(main.getSeed())));
            s.append(",\"players\":").append(getConfig().getBoolean("players", false));
            return s.append('}').toString();
        });
    }

    private String players() throws Exception { return sync(this::playersJson); }
    private String playersJson() {
        {
            StringBuilder s = new StringBuilder("{\"players\":[");
            boolean first = true;
            for (Player p : Bukkit.getOnlinePlayers()) {
                var l = p.getLocation();
                s.append(first ? "" : ",").append("{\"name\":").append(str(p.getName())).append(",\"dim\":").append(str(dimOf(p.getWorld())))
                    .append(",\"x\":").append(r2(l.getX())).append(",\"y\":").append(r2(l.getY())).append(",\"z\":").append(r2(l.getZ()))
                    .append(",\"yaw\":").append(r1(l.getYaw())).append(",\"pitch\":").append(r1(l.getPitch())).append(",\"uuid\":").append(str(p.getUniqueId().toString()));
                if (p.isSneaking()) s.append(",\"sneak\":true");
                var skin = p.getPlayerProfile().getTextures();   // (an offline-mode server's profiles have none: the page uses a default skin)
                if (skin.getSkin() != null) s.append(",\"skin\":").append(str(skin.getSkin().toString())).append(",\"slim\":").append(skin.getSkinModel() == org.bukkit.profile.PlayerTextures.SkinModel.SLIM);
                if (skin.getCape() != null) s.append(",\"cape\":").append(str(skin.getCape().toString()));
                s.append('}');
                first = false;
            }
            return s.append("]}").toString();
        }
    }

    /** The chunks of region (rx, rz) that exist: those in the region file's header plus those loaded now. Edge chunks that
     *  were never finished are among them; /chunk answers 404 for those. */
    private String region(World w, int rx, int rz) throws Exception {
        boolean[] has = new boolean[1024];
        File f = regionFile(w, rx, rz);
        if (f != null && f.length() >= 4096) {
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                byte[] head = new byte[4096];
                raf.readFully(head);
                for (int i = 0; i < 1024; i++) has[i] = head[i * 4 + 3] != 0;
            }
        }
        List<int[]> loaded = sync(() -> {
            List<int[]> out = new ArrayList<>();
            for (var c : w.getLoadedChunks()) if (c.getX() >> 5 == rx && c.getZ() >> 5 == rz) out.add(new int[]{c.getX(), c.getZ()});
            return out;
        });
        for (int[] c : loaded) has[(c[0] & 31) + (c[1] & 31) * 32] = true;
        StringBuilder s = new StringBuilder("{\"chunks\":[");
        boolean first = true;
        for (int i = 0; i < 1024; i++) if (has[i]) { s.append(first ? "" : ",").append(i); first = false; }
        return s.append("]}").toString();
    }
    private File regionFile(World w, int rx, int rz) {
        String name = "r." + rx + "." + rz + ".mca";
        File root = w.getWorldFolder();
        String k = w.getKey().getKey();
        File[] tries = {new File(root, "region"), new File(root, "dimensions/minecraft/" + k + "/region"),
            new File(Bukkit.getWorldContainer(), Bukkit.getWorlds().get(0).getName() + "/dimensions/minecraft/" + k + "/region"),
            new File(root, (w.getEnvironment() == World.Environment.NETHER ? "DIM-1" : "DIM1") + "/region")};
        for (File d : tries) { File f = new File(d, name); if (f.isFile()) return f; }
        return null;
    }

    /** The chunk's blocks, if it was generated (never generates one): the chunk is loaded without generating and copied. */
    private ChunkSnapshot snapshot(World w, int x, int z) throws Exception {
        CompletableFuture<ChunkSnapshot> out = new CompletableFuture<>();
        Bukkit.getScheduler().runTask(this, () -> w.getChunkAtAsync(x, z, false).whenComplete((c, e) -> {
            if (e != null) out.completeExceptionally(e);
            else out.complete(c == null ? null : c.getChunkSnapshot(false, true, false));
        }));
        return out.get(20, TimeUnit.SECONDS);
    }

    // ---- the chunk body: a minimal saved-chunk NBT, zlib-compressed ---------------------------------------------------------
    private static byte[] encode(ChunkSnapshot s, int minY, int maxY) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream o = new DataOutputStream(new DeflaterOutputStream(bytes))) {
            o.writeByte(10); o.writeUTF("");                                   // root compound
            o.writeByte(8); o.writeUTF("Status"); o.writeUTF("minecraft:full");
            List<Integer> ys = new ArrayList<>();
            for (int sy = minY >> 4; sy < maxY >> 4; sy++) if (!s.isSectionEmpty(sy - (minY >> 4))) ys.add(sy);
            o.writeByte(9); o.writeUTF("sections"); o.writeByte(10); o.writeInt(ys.size());
            Map<Biome, String> biomeNames = new HashMap<>();
            for (int sy : ys) {
                o.writeByte(1); o.writeUTF("Y"); o.writeByte(sy);
                // blocks: palette of block-state strings, indices packed as the game does (no index spans two longs)
                Map<BlockData, Integer> ids = new HashMap<>();
                List<String> pal = new ArrayList<>();
                int[] idx = new int[4096];
                for (int y = 0; y < 16; y++) for (int z = 0; z < 16; z++) for (int x = 0; x < 16; x++) {
                    BlockData b = s.getBlockData(x, sy * 16 + y, z);
                    Integer id = ids.get(b);
                    if (id == null) { id = pal.size(); ids.put(b, id); pal.add(b.getAsString()); }
                    idx[(y * 16 + z) * 16 + x] = id;
                }
                o.writeByte(10); o.writeUTF("block_states");
                writePalette(o, pal, idx, Math.max(4, bits(pal.size())));
                o.writeByte(0);
                // biomes: one per 4x4x4 quart
                List<String> bpal = new ArrayList<>();
                Map<String, Integer> bids = new HashMap<>();
                int[] bidx = new int[64];
                for (int qy = 0; qy < 4; qy++) for (int qz = 0; qz < 4; qz++) for (int qx = 0; qx < 4; qx++) {
                    Biome b = s.getBiome(qx * 4, sy * 16 + qy * 4, qz * 4);
                    String n = biomeNames.computeIfAbsent(b, SeedcraftLive::biomeName);
                    Integer id = bids.get(n);
                    if (id == null) { id = bpal.size(); bids.put(n, id); bpal.add(n); }
                    bidx[(qy * 4 + qz) * 4 + qx] = id;
                }
                o.writeByte(10); o.writeUTF("biomes");
                writePalette(o, bpal, bidx, bits(bpal.size()));
                o.writeByte(0);
                o.writeByte(0);   // end of section
            }
            o.writeByte(0);   // end of root
        }
        return bytes.toByteArray();
    }
    @SuppressWarnings("deprecation")
    private static String biomeName(Biome b) { return b.getKey().toString(); }
    private static int bits(int n) { return n <= 1 ? 0 : 32 - Integer.numberOfLeadingZeros(n - 1); }
    private static void writePalette(DataOutputStream o, List<String> pal, int[] idx, int bits) throws IOException {
        o.writeByte(9); o.writeUTF("palette"); o.writeByte(8); o.writeInt(pal.size());
        for (String p : pal) o.writeUTF(p);
        if (pal.size() <= 1) return;
        int per = 64 / bits, n = (idx.length + per - 1) / per;
        o.writeByte(12); o.writeUTF("data"); o.writeInt(n);
        for (int i = 0; i < n; i++) {
            long v = 0;
            for (int j = 0; j < per && i * per + j < idx.length; j++) v |= (long) idx[i * per + j] << (j * bits);
            o.writeLong(v);
        }
    }

    // ---- small helpers ----------------------------------------------------------------------------------------------------
    private static String r1(double v) { return Double.toString(Math.round(v * 10) / 10.0); }
    private static String r2(double v) { return Double.toString(Math.round(v * 100) / 100.0); }
    private static String str(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 32) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    private static Map<String, String> query(String raw) {
        Map<String, String> m = new HashMap<>();
        if (raw == null) return m;
        for (String p : raw.split("&")) {
            int i = p.indexOf('=');
            if (i > 0) m.put(java.net.URLDecoder.decode(p.substring(0, i), StandardCharsets.UTF_8), java.net.URLDecoder.decode(p.substring(i + 1), StandardCharsets.UTF_8));
        }
        return m;
    }
    private static void json(HttpExchange ex, String body) throws IOException {
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        send(ex, 200, "application/json", body.getBytes(StandardCharsets.UTF_8));
    }
    private static void text(HttpExchange ex, int code, String msg) throws IOException {
        send(ex, code, "text/plain; charset=utf-8", msg.getBytes(StandardCharsets.UTF_8));
    }
    private static void send(HttpExchange ex, int code, String type, byte[] body) throws IOException {
        if (type != null) ex.getResponseHeaders().set("Content-Type", type);
        ex.sendResponseHeaders(code, body == null ? -1 : body.length);
        if (body != null) try (OutputStream o = ex.getResponseBody()) { o.write(body); }
    }
}
