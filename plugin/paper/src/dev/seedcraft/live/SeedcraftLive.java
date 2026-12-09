package dev.seedcraft.live;

import org.bukkit.Bukkit;
import org.bukkit.ChunkSnapshot;
import org.bukkit.World;
import org.bukkit.block.Biome;
import org.bukkit.block.Block;
import org.bukkit.configuration.file.YamlConfiguration;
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
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.DeflaterOutputStream;

/**
 * Seedcraft Server map (GitHub issue #8): shows this server's own, already generated chunks, live, on seedcraft.app's Server
 * map. The server needs nothing set up: /seedcraft link connects out to Seedcraft's relay over a secure WebSocket
 * (RelayLink) and prints a link; pages that open it reach this server through the relay. Nothing listens on this server.
 *
 * What a page can ask for (read-only; each request carries a number r, answered with the same r):
 *   {"t":"info"}                          version, height range, dimensions, the seed only if the config shares it
 *   {"t":"region","dim","rx","rz"}        which chunks of a 32x32-chunk region exist (region file header + loaded chunks)
 *   {"t":"sums","dim","c":[x,z,v,…][,"top"]}  up to 32 chunks' map summaries in one binary message, as "chunks" below: each
 *                                         column's top block, height, biome and water depth (summary()), ~0.5 KB a chunk,
 *                                         so a page paints its map at once and the full chunks fill in after
 *   {"t":"chunks","dim","c":[x,z,v,…]}    up to 16 finished chunks' blocks and biomes in one binary message (wantChunks):
 *                                         each a zlib-compressed NBT compound shaped like a saved chunk ("Status" and
 *                                         "sections" with block_states and biomes only: no block entities, entities, player
 *                                         data or seed), or "never generated" (nothing new is generated), or "unchanged"
 *                                         since the version v the page already has
 * Busy (too many requests from that page, or too much waiting to go out): {"r","busy":true}, and the page asks again later.
 * Sent to every page while anyone is watching: "players" (10 times a second while anyone moves, and once a second), "swing"
 * (arm swings) and "blocks" (changed blocks, every 200 ms).
 */
public final class SeedcraftLive extends JavaPlugin {
    private static final int VIEWER_PER_SECOND = 400;    // a page's requests a second, each chunk in a batch counted
    private static final int BATCH_MAX = 16;             // chunks in one request (and one answer: ~90 KB, at most ~500 KB)
    private static final int MAX_WANTS = 512;            // chunks waiting to be read, from every page together
    private static final long MAX_QUEUED = 4 << 20;      // bytes waiting to go out to the relay before chunks are refused
    private static final int MAX_COORD = 1_900_000;      // chunk coordinates (the world border is at 30 million blocks)

    private RelayLink relay;
    private volatile int viewers;
    private String linkSecret = "", linkKey = "";
    private File linkFile;
    private ThreadPoolExecutor work;
    private final Map<Integer, int[]> rate = new ConcurrentHashMap<>();   // viewer -> {second, requests}
    private final Map<String, byte[]> cache = java.util.Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, byte[]> e) { return size() > 4096; }   // (~25 MB: a large view's chunks)
    });

    @Override public void onEnable() {
        saveDefaultConfig();
        work = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(64), r -> { Thread t = new Thread(r, "Seedcraft requests"); t.setDaemon(true); return t; });
        encoders = java.util.concurrent.Executors.newFixedThreadPool(CHUNK_THREADS, r -> { Thread t = new Thread(r, "Seedcraft chunks"); t.setDaemon(true); return t; });
        getServer().getPluginManager().registerEvents(new Changes(), this);
        Bukkit.getScheduler().runTaskTimer(this, this::tick, 1, 1);
        // the link survives a reload or restart: it's kept in plugins/SeedcraftLive/link.yml until /seedcraft revoke
        linkFile = new File(getDataFolder(), "link.yml");
        if (linkFile.isFile()) {
            YamlConfiguration y = YamlConfiguration.loadConfiguration(linkFile);
            linkSecret = y.getString("secret", ""); linkKey = y.getString("key", "");
            var ts = y.getConfigurationSection("tokens");
            if (ts != null) for (String h : ts.getKeys(false)) {
                var s = ts.getConfigurationSection(h); if (s == null) continue;
                try { tokens.put(h, new Token(java.util.UUID.fromString(s.getString("uuid", "")), s.getString("name", "?"), s.getLong("made"), s.getString("kind", "verify"), s.getString("key", null))); }
                catch (IllegalArgumentException bad) { /* (not a UUID: skipped) */ }
            }
            var gs = y.getConfigurationSection("gone");
            if (gs != null) for (String h : gs.getKeys(false)) gone.put(h, new long[]{gs.getLong(h + ".at"), "expired".equals(gs.getString(h + ".why")) ? 1 : 0});
        }
        Bukkit.getScheduler().runTaskTimer(this, this::recheck, 100, 100);
        if (!linkSecret.isEmpty()) { connect(); getLogger().info("Seedcraft Server map: link " + linkUrl()); }
        else getLogger().info("Seedcraft Server map: nothing is shared until an operator runs /seedcraft link");
    }

    @Override public void onDisable() {
        if (relay != null) relay.stop(true);
        relay = null;
        if (work != null) work.shutdownNow();   // (its threads would outlive a /reload)
        if (encoders != null) encoders.shutdownNow();
    }

    private String origin() { return getConfig().getString("relay", "https://seedcraft.app").replaceAll("/+$", ""); }
    /** The server's link: with its key when the access setting is "key" (else anyone with it, or who verifies, may view). */
    private String linkUrl() { return origin() + "/server-map/#s=" + RelayLink.linkId(linkSecret) + (access().equals("key") ? "&k=" + linkKey : ""); }
    private void connect() {
        if (relay != null) relay.stop(true);
        viewers = 0; who.clear(); codes.clear();
        relay = new RelayLink(getLogger(), origin(), linkSecret, getPluginMeta().getVersion(), this::fromRelay, () -> { });
        relay.start();
    }

    // ---- /seedcraft link | revoke | status --------------------------------------------------------------------------------
    @Override public boolean onCommand(CommandSender sender, Command cmd, String label, String[] args) {
        String sub = args.length > 0 ? args[0].toLowerCase() : "status";
        if (sub.equals("verify")) { verify(sender, args.length > 1 ? args[1] : ""); return true; }
        // a player's own link (if they're allowed to view: the allow setting), and revoking their own
        if (sender instanceof Player pl && (sub.equals("link") || (sub.equals("revoke") && args.length < 2))) {
            if (sub.equals("link")) playerLink(pl); else revokePlayer(sender, pl.getUniqueId(), pl.getName(), true);
            return true;
        }
        if (!sender.isOp()) { sender.sendMessage("Only operators can use /seedcraft " + sub + ". /seedcraft link gives you your own link; /seedcraft verify <code> signs the map in as you."); return true; }
        if (sub.equals("revoke") && args.length > 1 && !args[1].equalsIgnoreCase("all")) {
            org.bukkit.OfflinePlayer t = Bukkit.getOfflinePlayerIfCached(args[1]);
            if (t == null) { sender.sendMessage("Seedcraft: no player called " + args[1] + " has been on this server."); return true; }
            revokePlayer(sender, t.getUniqueId(), t.getName(), false);
            return true;
        }
        switch (sub) {
            case "link" -> {   // (the console: the server's own link, which doesn't expire)
                if (linkSecret.isEmpty()) {
                    linkSecret = RelayLink.random(32); linkKey = RelayLink.random(18);
                    saveLink();
                    connect();
                } else if (relay == null || !relay.connected()) connect();   // (and at once, not at the next retry)
                String url = linkUrl();
                if (sender instanceof Player) {   // a clickable link in chat
                    sender.sendMessage(net.kyori.adventure.text.Component.text("Seedcraft: ")
                        .append(net.kyori.adventure.text.Component.text("[Open the map]", net.kyori.adventure.text.format.NamedTextColor.GREEN)
                            .clickEvent(net.kyori.adventure.text.event.ClickEvent.openUrl(url))
                            .hoverEvent(net.kyori.adventure.text.event.HoverEvent.showText(net.kyori.adventure.text.Component.text(switch (access()) {
                                case "public" -> "Opens this world on the Seedcraft Server map. Anyone with the link can see the map (access: public). /seedcraft revoke ends it.";
                                case "verify" -> "Opens this world on the Seedcraft Server map. Visitors sign in with /seedcraft verify <code> (access: verify). /seedcraft revoke ends it.";
                                default -> "Opens this world on the Seedcraft Server map. Anyone with the link can see the map: share it with care. /seedcraft revoke ends it.";
                            })))));
                } else sender.sendMessage("Seedcraft link: " + url);
                getLogger().info("Seedcraft link: " + url);
            }
            case "revoke" -> {
                if (relay != null) relay.revoke();
                relay = null; viewers = 0;
                linkSecret = ""; linkKey = ""; tokens.clear(); gone.clear(); who.clear(); codes.clear();
                if (linkFile.isFile() && !linkFile.delete()) getLogger().warning("Seedcraft: couldn't delete " + linkFile);
                cache.clear();
                sender.sendMessage("Seedcraft: the link is revoked. Everyone viewing was disconnected and the old link no longer works. /seedcraft link makes a new one.");
            }
            case "status" -> {
                if (linkSecret.isEmpty()) sender.sendMessage("Seedcraft: no link. /seedcraft link makes one.");
                else if (relay != null && relay.connected()) sender.sendMessage("Seedcraft: connected to " + origin() + ", " + viewers + " viewing (access: " + access() + ", allow: " + String.join(", ", allowList()) + ").");
                else sender.sendMessage("Seedcraft: not connected" + (relay != null && relay.problem() != null ? ": " + relay.problem() : "") + ". Retrying by itself.");
            }
            default -> sender.sendMessage("Usage: /seedcraft link | revoke [player | all] | status | verify <code>");
        }
        return true;
    }
    @Override public List<String> onTabComplete(CommandSender sender, Command cmd, String label, String[] args) {
        List<String> subs = sender.isOp() ? List.of("link", "revoke", "status", "verify") : List.of("link", "revoke", "verify");
        if (args.length == 2 && args[0].equalsIgnoreCase("revoke") && sender.isOp()) {
            List<String> names = new ArrayList<>(List.of("all")); for (Token t : tokens.values()) if (!names.contains(t.name())) names.add(t.name());
            return names.stream().filter(s -> s.toLowerCase().startsWith(args[1].toLowerCase())).toList();
        }
        return args.length == 1 ? subs.stream().filter(s -> s.startsWith(args[0].toLowerCase())).toList() : List.of();
    }
    private void saveLink() {
        YamlConfiguration y = new YamlConfiguration();
        y.options().setHeader(List.of("Seedcraft Server map link: made by /seedcraft link, deleted by /seedcraft revoke. Keep it private."));
        y.set("secret", linkSecret); y.set("key", linkKey);
        for (var e : tokens.entrySet()) {   // (by the SHA-256 of each key: a verified page's key itself isn't kept)
            Token t = e.getValue(); String p = "tokens." + e.getKey() + ".";
            y.set(p + "uuid", t.uuid().toString()); y.set(p + "name", t.name()); y.set(p + "made", t.made()); y.set(p + "kind", t.kind());
            if (t.key() != null) y.set(p + "key", t.key());
        }
        for (var e : gone.entrySet()) { y.set("gone." + e.getKey() + ".at", e.getValue()[0]); y.set("gone." + e.getKey() + ".why", e.getValue()[1] == 1 ? "expired" : "revoked"); }
        try { getDataFolder().mkdirs(); y.save(linkFile); } catch (IOException e) { getLogger().warning("Seedcraft: couldn't save the link: " + e.getMessage()); }
    }

    // ---- requests from pages, through the relay ---------------------------------------------------------------------------
    private static final Pattern ROUTED = Pattern.compile("^(\\d{1,6}):(\\{.*\\})$", Pattern.DOTALL);
    private static final Pattern FIELD = Pattern.compile("\"(\\w+)\"\\s*:\\s*(?:\"([^\"\\\\]{0,64})\"|(-?\\d{1,9})|(true|false))");
    private void fromRelay(String msg) {
        Matcher m = ROUTED.matcher(msg);
        if (!m.matches()) {   // from the relay itself
            Map<String, String> j = fields(msg);
            if ("viewers".equals(j.get("t"))) viewers = Integer.parseInt(j.getOrDefault("n", "0"));
            else if ("gone".equals(j.get("t"))) { int v = Integer.parseInt(j.getOrDefault("v", "0")); rate.remove(v); who.remove(v); codes.values().removeIf(c -> c.v() == v); }
            else if ("auth".equals(j.get("t"))) {
                int v = Integer.parseInt(j.getOrDefault("v", "0"));
                String kh = j.getOrDefault("kh", ""); boolean verify = "true".equals(j.get("verify")), again = "true".equals(j.get("again"));
                Bukkit.getScheduler().runTask(this, () -> auth(v, kh, verify, again));
            }
            return;
        }
        int v = Integer.parseInt(m.group(1));
        Map<String, String> q = fields(m.group(2));
        String t = q.getOrDefault("t", ""), r = q.getOrDefault("r", "0");
        if (!r.matches("\\d{1,9}") || v == 0) return;
        RelayLink link = relay; if (link == null) return;
        if (t.equals("chunks") || t.equals("sums")) {
            int top = q.containsKey("top") ? Integer.parseInt(q.get("top")) : Integer.MAX_VALUE;
            wantChunks(link, v, Integer.parseInt(r), q.get("dim"), m.group(2), t.equals("sums"), top);
            return;
        }
        if (!allowed(v, 1)) { reply(link, v, r, "\"busy\":true"); return; }
        try {
            work.execute(() -> {
                try { answer(link, v, Integer.parseInt(r), t, q); }
                catch (NumberFormatException | NullPointerException e) { reply(link, v, r, "\"error\":\"bad request\""); }
                catch (Exception e) {
                    if (work.isShutdown()) return;   // (the plugin is stopping: answers in flight are dropped)
                    getLogger().warning("Seedcraft: " + e); reply(link, v, r, "\"error\":\"server error\"");
                }
            });
        } catch (RejectedExecutionException e) { reply(link, v, r, "\"busy\":true"); }
    }
    private void answer(RelayLink link, int v, int r, String t, Map<String, String> q) throws Exception {
        switch (t) {
            case "info" -> reply(link, v, String.valueOf(r), info());
            case "region" -> {
                World w = world(q.get("dim"));
                int rx = Integer.parseInt(q.get("rx")), rz = Integer.parseInt(q.get("rz"));
                if (w == null || Math.abs(rx) > MAX_COORD >> 5 || Math.abs(rz) > MAX_COORD >> 5) { reply(link, v, String.valueOf(r), "\"chunks\":[]"); return; }
                reply(link, v, String.valueOf(r), region(w, rx, rz));
            }
            default -> reply(link, v, String.valueOf(r), "\"error\":\"not a request\"");
        }
    }
    private static void reply(RelayLink link, int v, String r, String fields) { link.sendText(v + ":{\"r\":" + r + (fields.isEmpty() ? "" : "," + fields) + "}"); }
    private boolean allowed(int v, int n) {
        long now = System.currentTimeMillis() / 1000;
        int[] w = rate.computeIfAbsent(v, k -> new int[]{(int) now, 0});
        synchronized (w) {
            if (w[0] != (int) now) { w[0] = (int) now; w[1] = 0; }
            return (w[1] += n) <= VIEWER_PER_SECOND;
        }
    }

    // ---- who may view (config: access and allow) ---------------------------------------------------------------------------
    // The relay asks about each page signing in ({"t":"auth","v","kh","verify"}: the SHA-256 of the key it came with, if any)
    // and the plugin lets it in, turns it away, or gives it a code to show:
    //   access: key     the server's link with its key (/seedcraft link)
    //   access: public  anyone with the server's link
    //   access: verify  the page shows a short code; /seedcraft verify <code> in game signs that page in as that player, and
    //                   gives it a key of its own to come back with. Nothing about the player's connection is kept or compared.
    // allow (key's and verify's player keys): everyone, or players who are whitelisted, online, op (several: all of them).
    // The server's own key (a link from /seedcraft link) is always let in, except with access: public, where nothing is needed.
    /** A key given to a player's page: whose, when, and how (verify: a page signed in by a code; link: a player's own link). */
    private record Token(java.util.UUID uuid, String name, long made, String kind, String key) { }
    private record Code(int v, long until) { }
    private final Map<String, Token> tokens = new ConcurrentHashMap<>();   // SHA-256 of the key (hex) -> whose
    private final Map<String, long[]> gone = new ConcurrentHashMap<>();    // a revoked or expired key's SHA-256 -> {when, 1 if expired}
    private final Map<Integer, java.util.UUID> who = new ConcurrentHashMap<>();   // page -> the player it's signed in as
    private final Map<String, Code> codes = new ConcurrentHashMap<>();      // a code shown on a page -> that page
    private static final long CODE_MS = 120_000, GONE_MS = 30L * 86_400_000;
    private int rechecks;
    private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // (no 0/O or 1/I)

    private String access() { String a = getConfig().getString("access", "key").trim().toLowerCase(); return a.equals("public") || a.equals("verify") ? a : "key"; }
    private List<String> allowList() {
        List<String> l = new ArrayList<>();
        for (String s : getConfig().getString("allow", "op").toLowerCase().split("[,\\s]+")) if (List.of("whitelisted", "online", "op").contains(s)) l.add(s);
        return l.isEmpty() ? List.of("everyone") : l;
    }
    /** Why a player may not view now (null: they may), and the code to close with: 4013 for "not now" (offline), else 4003. */
    private Object[] refusal(org.bukkit.OfflinePlayer p) {
        List<String> a = allowList();
        if (a.contains("op") && !p.isOp()) return new Object[]{4003, "Only operators can see this map"};
        if (a.contains("whitelisted") && !p.isWhitelisted() && !p.isOp()) return new Object[]{4003, "Only whitelisted players can see this map"};
        if (a.contains("online") && !p.isOnline()) return new Object[]{4013, "Only players who are on the server can see this map: join, and it carries on"};
        return null;
    }
    private void admit(int v, String name, String token) {
        RelayLink l = relay; if (l == null) return;
        l.sendText("{\"t\":\"admit\",\"v\":" + v + (name == null ? "" : ",\"who\":" + str(name)) + (token == null ? "" : ",\"token\":" + str(token)) + "}");
    }
    private void deny(int v, int code, String why) {
        RelayLink l = relay; if (l != null) l.sendText("{\"t\":\"deny\",\"v\":" + v + ",\"code\":" + code + ",\"why\":" + str(why) + "}");
        who.remove(v);
    }
    /** (main thread) A page signing in, or one already in asked about again (again: the plugin reconnected). */
    private void auth(int v, String kh, boolean verify, boolean again) {
        String mode = access();
        if (!kh.isEmpty() && !mode.equals("public") && kh.equals(RelayLink.hex(RelayLink.sha256(linkKey)))) { if (!again) admit(v, null, null); return; }   // (the server's link)
        Token t = kh.isEmpty() ? null : tokens.get(kh);
        if (t != null && !mode.equals("public") && expired(t)) { endTokens(t.uuid(), true); deny(v, 4010, "This link has expired"); return; }
        if (t != null && !mode.equals("public")) {
            org.bukkit.OfflinePlayer p = Bukkit.getOfflinePlayer(t.uuid());
            Object[] no = refusal(p);
            if (no != null) { deny(v, (int) no[0], (String) no[1]); return; }
            who.put(v, t.uuid());
            if (!again) admit(v, p.getName() != null ? p.getName() : t.name(), null);
            return;
        }
        long[] g = kh.isEmpty() ? null : gone.get(kh);
        if (g != null && !mode.equals("public")) { deny(v, g[1] == 1 ? 4010 : 4001, g[1] == 1 ? "This link has expired" : "This link was revoked"); return; }
        if (mode.equals("public")) { if (!again) admit(v, null, null); return; }
        if (mode.equals("verify") && !again) {
            codes.values().removeIf(c -> c.v() == v || c.until() < System.currentTimeMillis());
            if (codes.size() >= 64) { deny(v, 4013, "Too many pages are signing in just now: try again in a minute"); return; }
            String code;
            do { StringBuilder b = new StringBuilder(); var rnd = new java.security.SecureRandom(); for (int i = 0; i < 6; i++) b.append(CODE_CHARS.charAt(rnd.nextInt(CODE_CHARS.length()))); code = b.toString(); } while (codes.containsKey(code));
            codes.put(code, new Code(v, System.currentTimeMillis() + CODE_MS));
            RelayLink l = relay; if (l != null) l.sendText("{\"t\":\"code\",\"v\":" + v + ",\"code\":\"" + code + "\",\"ttl\":" + CODE_MS / 1000 + "}");
            return;
        }
        deny(v, 4003, mode.equals("key") ? "This map needs a link with its key: ask an operator for one (/seedcraft link)" : "Signed out: sign in again");
    }
    // ---- a player's own link, and links that expire --------------------------------------------------------------------
    // /seedcraft link in game gives that player a link of their own (access: key; with public or verify the server's link
    // is the same for everyone), if the allow setting lets them view. Every key given to a player (their link, or a browser
    // they verified) stops working once they haven't been on the server for link-expiry-days (30 by default; 0: never):
    // it's revoked by itself, and a page opening it is told it has expired.
    private void playerLink(Player p) {
        Object[] no = refusal(p);
        if (no != null) { p.sendMessage("Seedcraft: " + no[1] + ", so there's no link for you."); return; }
        if (linkSecret.isEmpty()) {   // (not shared yet: an operator's /seedcraft link shares it, and gives them their own link)
            if (!p.isOp()) { p.sendMessage("Seedcraft: the map isn't shared yet: an operator runs /seedcraft link first."); return; }
            linkSecret = RelayLink.random(32); linkKey = RelayLink.random(18); saveLink(); connect();
        }
        if (relay == null || !relay.connected()) connect();
        String url;
        if (access().equals("key")) {
            Token mine = null; for (Token t : tokens.values()) if (t.uuid().equals(p.getUniqueId()) && "link".equals(t.kind()) && t.key() != null) mine = t;
            if (mine == null) {
                String key = RelayLink.random(18);
                tokens.put(RelayLink.hex(RelayLink.sha256(key)), mine = new Token(p.getUniqueId(), p.getName(), System.currentTimeMillis(), "link", key));
                saveLink();
            }
            url = origin() + "/server-map/#s=" + RelayLink.linkId(linkSecret) + "&k=" + mine.key();
        } else url = linkUrl();
        int days = expiryDays();
        p.sendMessage(net.kyori.adventure.text.Component.text("Seedcraft: ")
            .append(net.kyori.adventure.text.Component.text("[Open the map]", net.kyori.adventure.text.format.NamedTextColor.GREEN)
                .clickEvent(net.kyori.adventure.text.event.ClickEvent.openUrl(url))
                .hoverEvent(net.kyori.adventure.text.event.HoverEvent.showText(net.kyori.adventure.text.Component.text(
                    "Your own link to this world on the Seedcraft Server map. Anyone you give it to can see the map as you can. "
                    + (days > 0 ? "It stops working once you haven't been on the server for " + days + " days. " : "") + "/seedcraft revoke ends it.")))));
    }
    private int expiryDays() { return Math.max(0, getConfig().getInt("link-expiry-days", 30)); }
    /** Every key given to a player ends (revoked, or expired); their pages are let go. */
    private void revokePlayer(CommandSender sender, java.util.UUID uuid, String name, boolean own) {
        int n = endTokens(uuid, false);
        if (sender != null) sender.sendMessage("Seedcraft: " + (n == 0 ? (own ? "you have" : name + " has") + " no links or sign-ins to revoke."
            : (own ? "your" : name + "'s") + " link" + (n == 1 ? " is" : "s and sign-ins are") + " revoked; anyone viewing with " + (n == 1 ? "it" : "them") + " was disconnected."));
    }
    private int endTokens(java.util.UUID uuid, boolean expired) {
        int n = 0; long now = System.currentTimeMillis();
        for (var it = tokens.entrySet().iterator(); it.hasNext(); ) {
            var e = it.next();
            if (!e.getValue().uuid().equals(uuid)) continue;
            it.remove(); gone.put(e.getKey(), new long[]{now, expired ? 1 : 0}); n++;
        }
        for (var e : who.entrySet()) if (e.getValue().equals(uuid)) deny(e.getKey(), expired ? 4010 : 4001, expired ? "This link has expired" : "This link was revoked");
        if (n > 0) saveLink();
        return n;
    }
    /** Whether a player's keys have expired: not on the server for link-expiry-days (counted from their last visit, or from
     *  when the key was made if that's later). */
    private boolean expired(Token t) {
        int days = expiryDays(); if (days == 0) return false;
        org.bukkit.OfflinePlayer p = Bukkit.getOfflinePlayer(t.uuid());
        if (p.isOnline()) return false;
        long last = Math.max(p.getLastSeen(), t.made());
        return System.currentTimeMillis() - last > days * 86_400_000L;
    }
    /** /seedcraft verify <code>: the page showing that code is signed in as this player (if they're allowed to view). */
    private void verify(CommandSender sender, String code) {
        // (the player typing it; or, through "execute as <player> run", that player)
        Player p = sender instanceof Player pl ? pl : sender instanceof org.bukkit.command.ProxiedCommandSender px && px.getCallee() instanceof Player pl ? pl : null;
        if (p == null) { sender.sendMessage("Seedcraft: /seedcraft verify is typed in game, by the player signing in."); return; }
        if (!access().equals("verify")) { p.sendMessage("Seedcraft: this server's map doesn't use codes (access: " + access() + ")."); return; }
        Code c = codes.remove(code.trim().toUpperCase());
        if (c == null || c.until() < System.currentTimeMillis()) { p.sendMessage("Seedcraft: that code isn't one the map is showing (or it ran out). The page shows a new one: type that."); return; }
        Object[] no = refusal(p);
        if (no != null) { p.sendMessage("Seedcraft: " + no[1] + "."); deny(c.v(), (int) no[0], (String) no[1]); return; }
        String token = RelayLink.random(24);
        tokens.put(RelayLink.hex(RelayLink.sha256(token)), new Token(p.getUniqueId(), p.getName(), System.currentTimeMillis(), "verify", null));
        saveLink();
        who.put(c.v(), p.getUniqueId());
        admit(c.v(), p.getName(), token);
        p.sendMessage("Seedcraft: the map is signed in as you. That browser stays signed in; /seedcraft revoke (operators) ends every sign-in.");
    }
    /** Every 5 s (main thread): pages signed in as a player who may no longer view (left, de-opped, off the whitelist) are let go. */
    private void recheck() {
        for (var e : who.entrySet()) {
            Object[] no = refusal(Bukkit.getOfflinePlayer(e.getValue()));
            if (no != null) deny(e.getKey(), (int) no[0], (String) no[1]);
        }
        long now = System.currentTimeMillis();
        codes.values().removeIf(c -> c.until() < now);
        if (++rechecks % 12 == 0) {   // (each minute: keys of players who haven't been on for link-expiry-days)
            java.util.Set<java.util.UUID> old = new java.util.HashSet<>();
            for (Token t : tokens.values()) if (expired(t)) old.add(t.uuid());
            for (var u : old) { endTokens(u, true); getLogger().info("Seedcraft: the map links of " + Bukkit.getOfflinePlayer(u).getName() + " expired (not on the server for " + expiryDays() + " days)"); }
        }
        if (gone.values().removeIf(g -> now - g[0] > GONE_MS)) saveLink();
    }

    // ---- chunks, many at a time ---------------------------------------------------------------------------------------------
    // {"t":"chunks","dim","c":[x, z, v, x, z, v, …],"r"} asks for up to BATCH_MAX chunks (v: the version of it the page has, or
    // -1). They're answered together in one binary message: u32 r, then for each chunk i32 x, i32 z, i32 version and i32 length
    // with its bytes (length 0: never generated; -1: unchanged, the page has these bytes). The main thread copies the chunks
    // (at most 8 ms a tick: loaded ones at once, others loaded without generating), and CHUNK_THREADS threads compress them, so
    // one round trip brings many chunks and the server's tick isn't held up. A page that kept a chunk, in memory or in its
    // cache, isn't sent it again while it's the same (crc).
    private static final Pattern COORDS = Pattern.compile("\"c\"\\s*:\\s*\\[([-\\d,\\s]{0,1000})\\]");
    private static final int SUMS_MAX = 32;   // summaries in one request
    private static final int CHUNK_THREADS = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2));
    private record Want(Batch b, int i, World w, String dim, int x, int z, int have, boolean sum, int top) { }
    /** A chunk's map summary, for the top it was made from (the nether's cut, or none). */
    private record Sum(int top, byte[] body) { }
    private final Map<String, Sum> sums = java.util.Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Sum> e) { return size() > 20000; }   // (~10 MB)
    });
    /** "dim,x,z" -> {crc, when, top} of its summary, as crcs for the chunks. */
    private final Map<String, long[]> sumCrcs = new ConcurrentHashMap<>();
    private static final class Batch {
        final RelayLink link; final int v, r; final int[] xz, ver; final byte[][] bodies; int left;
        Batch(RelayLink link, int v, int r, int[] xz) { this.link = link; this.v = v; this.r = r; this.xz = xz; bodies = new byte[xz.length / 2][]; ver = new int[bodies.length]; left = bodies.length; }
        void done(int i, int version, byte[] body) {
            synchronized (this) { bodies[i] = body; ver[i] = version; if (--left > 0) return; }
            int size = 8;
            for (byte[] x : bodies) size += 16 + (x == null || x == UNCHANGED || x == RETRY ? 0 : x.length);
            ByteBuffer out = ByteBuffer.allocate(size).putInt(v).putInt(r);
            for (int k = 0; k < bodies.length; k++) {
                byte[] x = bodies[k];
                out.putInt(xz[2 * k]).putInt(xz[2 * k + 1]).putInt(ver[k]).putInt(x == null ? 0 : x == UNCHANGED ? -1 : x == RETRY ? -2 : x.length);
                if (x != null && x != UNCHANGED && x != RETRY) out.put(x);
            }
            link.sendBinary(out.array());
        }
    }
    private static final byte[] UNCHANGED = new byte[0];
    /** (length -2) it couldn't be read just now (a load from disk too slow, or an error): ask again later. Not "never generated". */
    private static final byte[] RETRY = new byte[0];
    /** A chunk's version: the CRC-32 of its encoded bytes, so "unchanged" is only ever said of the same bytes, whatever
     *  changed the chunk (even something no event reports). Kept with the cached bytes; worked out again after a change. */
    private static int crc(byte[] body) { java.util.zip.CRC32 c = new java.util.zip.CRC32(); c.update(body); return (int) c.getValue(); }
    private final java.util.concurrent.ConcurrentLinkedQueue<Want> incoming = new java.util.concurrent.ConcurrentLinkedQueue<>();
    private final java.util.concurrent.atomic.AtomicInteger wanting = new java.util.concurrent.atomic.AtomicInteger();
    private final java.util.ArrayDeque<Want> waiting = new java.util.ArrayDeque<>(), waitingSums = new java.util.ArrayDeque<>();   // (main thread only)
    private final java.util.concurrent.atomic.AtomicInteger loading = new java.util.concurrent.atomic.AtomicInteger();   // chunks being loaded from disk now
    /** "dim,x,z" -> {crc of its bytes, when}: a page's kept copy is answered "unchanged" without reading the chunk at all.
     *  Forgotten when the chunk changes, and after 10 minutes (in case something changed it that no event reports). */
    private final Map<String, long[]> crcs = new ConcurrentHashMap<>();
    private static final long CRC_TTL = 600_000;
    private java.util.concurrent.ExecutorService encoders;

    private void wantChunks(RelayLink link, int v, int r, String dim, String json, boolean sum, int top) {
        Matcher c = COORDS.matcher(json);
        World w = world(dim);
        if (!c.find() || w == null) { reply(link, v, String.valueOf(r), "\"error\":\"bad request\""); return; }
        String[] parts = c.group(1).trim().isEmpty() ? new String[0] : c.group(1).trim().split("\\s*,\\s*");
        int n = Math.min(sum ? SUMS_MAX : BATCH_MAX, parts.length / 3);
        if (n == 0) { reply(link, v, String.valueOf(r), "\"error\":\"bad request\""); return; }
        if (!allowed(v, sum ? (n + 3) / 4 : n) || link.queued() > MAX_QUEUED || wanting.get() + n > MAX_WANTS) { reply(link, v, String.valueOf(r), "\"busy\":true"); return; }
        int[] xz = new int[2 * n], have = new int[n];
        try {
            for (int i = 0; i < n; i++) {
                xz[2 * i] = Integer.parseInt(parts[3 * i]); xz[2 * i + 1] = Integer.parseInt(parts[3 * i + 1]); have[i] = Integer.parseInt(parts[3 * i + 2]);
                if (Math.abs(xz[2 * i]) > MAX_COORD || Math.abs(xz[2 * i + 1]) > MAX_COORD) throw new NumberFormatException();
            }
        } catch (NumberFormatException e) { reply(link, v, String.valueOf(r), "\"error\":\"bad request\""); return; }
        Batch b = new Batch(link, v, r, xz);
        wanting.addAndGet(n);
        for (int i = 0; i < n; i++) incoming.add(new Want(b, i, w, dim, xz[2 * i], xz[2 * i + 1], have[i], sum, top));
    }
    private void finish(Want q, int version, byte[] body) { wanting.decrementAndGet(); q.b().done(q.i(), version, body); }
    /** Each tick (main thread): copy the chunks asked for, for up to 4 ms; compressing them happens on other threads. */
    private void readChunks() {
        for (Want q; (q = incoming.poll()) != null; ) (q.sum() ? waitingSums : waiting).add(q);
        long until = System.nanoTime() + 8_000_000, now = System.currentTimeMillis();
        while ((!waiting.isEmpty() || !waitingSums.isEmpty()) && System.nanoTime() < until) {
            // map summaries first: a page paints its whole map from them, then the full chunks (already made with them) follow
            var waiting = waitingSums.isEmpty() ? this.waiting : waitingSums;
            Want q = waiting.peekFirst();
            String ck = q.dim() + "," + q.x() + "," + q.z();
            long[] known = (q.sum() ? sumCrcs : crcs).get(ck);
            if (known != null && now - known[1] < CRC_TTL && (int) known[0] == q.have() && (!q.sum() || known[2] == q.top())) { waiting.pollFirst(); finish(q, q.have(), UNCHANGED); continue; }
            Sum s = q.sum() ? sums.get(ck) : null;
            byte[] hit = q.sum() ? (s != null && s.top() == q.top() ? s.body() : null) : cache.get(ck);
            if (hit != null) { waiting.pollFirst(); answer(q, hit); continue; }
            if (q.w().isChunkLoaded(q.x(), q.z())) { waiting.pollFirst(); encodeLater(q, ck, q.w().getChunkAt(q.x(), q.z()).getChunkSnapshot(true, true, false)); continue; }
            if (loading.get() >= 64) break;   // (loads from disk in flight: the rest wait for the next tick)
            waiting.pollFirst(); loading.incrementAndGet();
            // urgently (ahead of the server's own background loading), and never waited on for more than 5 s
            q.w().getChunkAtAsync(q.x(), q.z(), false, true).orTimeout(5, TimeUnit.SECONDS).whenComplete((ch, e) -> {
                loading.decrementAndGet();
                if (e != null) finish(q, 0, RETRY);
                else if (ch == null) finish(q, 0, null);
                else encodeLater(q, ck, ch.getChunkSnapshot(true, true, false));
            });
        }
    }
    /** The chunk's bytes for the page, or "unchanged" if the page's copy is these same bytes. */
    private void answer(Want q, byte[] body) {
        int v = crc(body);
        if (q.sum()) sumCrcs.put(q.dim() + "," + q.x() + "," + q.z(), new long[]{v, System.currentTimeMillis(), q.top()});
        else crcs.put(q.dim() + "," + q.x() + "," + q.z(), new long[]{v, System.currentTimeMillis()});
        finish(q, v, q.have() == v ? UNCHANGED : body);
    }
    private void encodeLater(Want q, String ck, ChunkSnapshot snap) {
        int min = q.w().getMinHeight(), max = q.w().getMaxHeight();
        try {
            encoders.execute(() -> {
                byte[] body = null;
                try {
                    if (q.sum()) {
                        body = summary(snap, min, max, q.top()); sums.put(ck, new Sum(q.top(), body));
                        // (its full chunk is asked for next: made now from the same copy, so it isn't loaded from disk twice)
                        if (!cache.containsKey(ck)) cache.put(ck, encode(snap, min, max));
                    } else { body = encode(snap, min, max); cache.put(ck, body); }
                }
                catch (Exception e) { if (!encoders.isShutdown()) getLogger().warning("Seedcraft: " + e); }
                if (body == null) finish(q, 0, RETRY); else answer(q, body);
            });
        } catch (RejectedExecutionException e) { finish(q, 0, RETRY); }
    }
    /** A flat JSON object's string and integer fields (pages' requests and the relay's notes are nothing more). */
    private static Map<String, String> fields(String json) {
        Map<String, String> m = new HashMap<>();
        Matcher f = FIELD.matcher(json);
        while (f.find()) m.put(f.group(1), f.group(2) != null ? f.group(2) : f.group(3) != null ? f.group(3) : f.group(4));
        return m;
    }

    // ---- live events: players 10 times a second while they move, changed blocks every 200 ms (only while anyone watches) -----
    private final Set<Block> changed = new java.util.LinkedHashSet<>();   // (main thread only)
    private String lastPlayers;
    private int ticks;

    private void mark(Block b) { if (changed.size() < 8192) changed.add(b); }
    /** A change that can cut a fluid off (placing, breaking, a bucket, a sponge, an explosion, a piston, a command): marked, and
     *  settled if a fluid is at or next to it. (Not fluids spreading or forming: those have events of their own.) */
    private void cut(Block b) { mark(b); if (nearFluid(b)) settle(b); }

    // Water and lava drain away over the following seconds through fluid ticks, which fire no event per block (only spreading
    // does). So a change at or next to a fluid (a bucket filled, a block placed in a flow, a sponge, a source broken) keeps
    // its chunk, and the neighbours the flow can reach, being sent again every half second: 4 s for water, 12 s for lava.
    private record Settle(World w, int cx, int cz, int y) { }
    private final Map<Settle, Integer> settling = new LinkedHashMap<>();   // (main thread only) -> rounds left
    private static final org.bukkit.block.BlockFace[] AROUND = {org.bukkit.block.BlockFace.SELF, org.bukkit.block.BlockFace.UP,
        org.bukkit.block.BlockFace.NORTH, org.bukkit.block.BlockFace.SOUTH, org.bukkit.block.BlockFace.EAST, org.bukkit.block.BlockFace.WEST};
    private static int fluid(Block b) {
        org.bukkit.Material m = b.getType();
        if (m == org.bukkit.Material.LAVA) return 2;
        if (m == org.bukkit.Material.WATER || m == org.bukkit.Material.BUBBLE_COLUMN || b.getBlockData() instanceof org.bukkit.block.data.Waterlogged w && w.isWaterlogged()) return 1;
        return 0;
    }
    private int fluidAt;   // (what nearFluid found: 1 water, 2 lava)
    private boolean nearFluid(Block b) {
        fluidAt = 0;
        if (!b.getWorld().isChunkLoaded(b.getX() >> 4, b.getZ() >> 4)) return false;
        for (var f : AROUND) { Block n = b.getRelative(f); if (n.getWorld().isChunkLoaded(n.getX() >> 4, n.getZ() >> 4)) fluidAt = Math.max(fluidAt, fluid(n)); }
        return fluidAt > 0;
    }
    private void settle(Block b) { settle(b, fluidAt); }
    private void settle(Block b, int kind) {
        if (kind == 0 || settling.size() > 64) return;
        int rounds = kind == 2 ? 24 : 8, cx = b.getX() >> 4, cz = b.getZ() >> 4, lx = b.getX() & 15, lz = b.getZ() & 15;
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) {
            if ((dx < 0 && lx > 7) || (dx > 0 && lx < 8) || (dz < 0 && lz > 7) || (dz > 0 && lz < 8)) continue;   // (a flow reaches 7 blocks)
            settling.merge(new Settle(b.getWorld(), cx + dx, cz + dz, b.getY()), rounds, Math::max);
        }
    }
    /** Every 10 ticks: one block of each settling chunk marked (its middle), so pages fetch it again. */
    private void settleTick() {
        if (settling.isEmpty()) return;
        var it = settling.entrySet().iterator();
        while (it.hasNext()) {
            var e = it.next(); Settle s = e.getKey();
            if (changed.size() < 8192 && s.w().isChunkLoaded(s.cx(), s.cz())) changed.add(s.w().getBlockAt((s.cx() << 4) + 8, s.y(), (s.cz() << 4) + 8));
            if (e.getValue() <= 1) it.remove(); else e.setValue(e.getValue() - 1);
        }
    }
    private static final Pattern AREA_CMD = Pattern.compile("(?:^|\\s|/)(?:minecraft:)?(fill|setblock|clone)\\s+(.*)$");
    private static final Pattern IN_DIM = Pattern.compile("\\bin\\s+(?:minecraft:)?(overworld|the_nether|the_end)\\b");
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
            if (b[0] == b[3] && b[1] == b[4] && b[2] == b[5]) { cut(world.getBlockAt(b[0], b[1], b[2])); return; }   // (setblock: the block itself, so a fluid there settles)
            for (int cx = x0; cx <= x1; cx++) for (int cz = z0; cz <= z1; cz++) cut(world.getBlockAt(cx << 4, y, cz << 4));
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
        if (!incoming.isEmpty() || !waiting.isEmpty() || !waitingSums.isEmpty()) readChunks();
        RelayLink link = relay;
        boolean watched = link != null && link.connected() && viewers > 0;
        // players: every 2 ticks (10 a second) while anyone moves, nothing while nobody does; stamped with the server's time (ms),
        // which the page interpolates on (arrival times are uneven)
        if (ticks % 2 == 0 && watched && getConfig().getBoolean("players", true)) {
            String p = playersJson();
            // (and once a second unchanged: the page knows a player who stopped has stopped, and its clock stays fresh)
            // (with the world's game time, gt: the page's clouds drift from it, so they're where they are in game)
            if (!p.equals(lastPlayers) || ticks % 20 == 0) { lastPlayers = p; broadcast(link, "players", "\"t\":" + System.currentTimeMillis() + ",\"gt\":" + Bukkit.getWorlds().get(0).getGameTime() + "," + p.substring(1, p.length() - 1)); }
            // arm swings since the last update (hitting, using, placing, breaking): the page swings the model's arm
            if (!swung.isEmpty()) {
                StringBuilder s = new StringBuilder("\"t\":").append(System.currentTimeMillis()).append(",\"names\":[");
                boolean first = true;
                for (String n : swung) { s.append(first ? "" : ",").append(str(n)); first = false; }
                broadcast(link, "swing", s.append("]").toString());
            }
        }
        if (ticks % 2 == 0) swung.clear();
        if (ticks % 10 == 0) settleTick();
        // chunks generated since the last time (a player exploring past the edge): pages add them to what's there and fetch
        // the ones in view. {"ev":"chunks","dim","c":[x, z, x, z, …]}, one message per dimension
        if (ticks % 10 == 0 && !newChunks.isEmpty()) {
            if (watched) for (var e : newChunks.entrySet()) {
                StringBuilder s = new StringBuilder("\"dim\":").append(str(e.getKey())).append(",\"c\":[");
                boolean first = true;
                for (long k : e.getValue()) { s.append(first ? "" : ",").append((int) (k >> 32)).append(',').append((int) k); first = false; }
                broadcast(link, "chunks", s.append("]").toString());
            }
            newChunks.clear();
        }
        if (ticks % 4 == 0 && !changed.isEmpty()) {
            StringBuilder s = new StringBuilder("\"changes\":[");
            boolean first = true;
            for (Block b : changed) {
                String dim = dimOf(b.getWorld());
                String ck = dim + "," + (b.getX() >> 4) + "," + (b.getZ() >> 4);
                cache.remove(ck); crcs.remove(ck); sums.remove(ck); sumCrcs.remove(ck);   // (its bytes, and so its version, are worked out again)
                s.append(first ? "" : ",").append("{\"dim\":").append(str(dim)).append(",\"x\":").append(b.getX()).append(",\"y\":").append(b.getY())
                    .append(",\"z\":").append(b.getZ()).append(",\"state\":").append(str(b.getBlockData().getAsString())).append('}');
                first = false;
            }
            changed.clear();
            if (watched) broadcast(link, "blocks", s.append("]").toString());
        }
    }
    /** To every page: {"ev": type, …fields}. */
    private static void broadcast(RelayLink link, String type, String fields) { link.sendText("0:{\"ev\":\"" + type + "\"," + fields + "}"); }

    private final Map<String, Set<Long>> newChunks = new HashMap<>();   // (main thread only) dimension -> chunk x << 32 | z
    private final class Changes implements Listener {
        @EventHandler(priority = EventPriority.MONITOR) void on(org.bukkit.event.world.ChunkLoadEvent e) {
            if (!e.isNewChunk()) return;
            Set<Long> s = newChunks.computeIfAbsent(dimOf(e.getWorld()), k -> new java.util.LinkedHashSet<>());
            if (s.size() < 4096) s.add((long) e.getChunk().getX() << 32 | (e.getChunk().getZ() & 0xffffffffL));
        }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockPlaceEvent e) { cut(e.getBlockPlaced()); swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockBreakEvent e) { cut(e.getBlock()); swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(org.bukkit.event.player.PlayerAnimationEvent e) { swung.add(e.getPlayer().getName()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockExplodeEvent e) { cut(e.getBlock()); e.blockList().forEach(SeedcraftLive.this::mark); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(EntityExplodeEvent e) { cut(e.getLocation().getBlock()); e.blockList().forEach(SeedcraftLive.this::mark); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFromToEvent e) { mark(e.getToBlock()); }
        // a flowing fluid's level changing, down to drying up: water and lava draining away after their source goes, as it happens
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(org.bukkit.event.block.FluidLevelChangeEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFormEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockFadeEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockBurnEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(PlayerBucketEmptyEvent e) { mark(e.getBlock()); }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(PlayerBucketFillEvent e) { cut(e.getBlock()); }   // (and its flow draining: settle)
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(org.bukkit.event.block.SpongeAbsorbEvent e) {
            mark(e.getBlock()); for (var s : e.getBlocks()) mark(s.getBlock()); settle(e.getBlock(), 1);
        }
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
            cut(e.getBlock()); mark(e.getBlock().getRelative(e.getDirection()));
            for (Block b : e.getBlocks()) { mark(b); mark(b.getRelative(e.getDirection())); }
        }
        @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) void on(BlockPistonRetractEvent e) {
            cut(e.getBlock()); mark(e.getBlock().getRelative(e.getDirection().getOppositeFace()));
            for (Block b : e.getBlocks()) { mark(b); mark(b.getRelative(e.getDirection())); }
        }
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
            StringBuilder s = new StringBuilder("\"version\":").append(str(Bukkit.getMinecraftVersion()))
                .append(",\"minY\":").append(main.getMinHeight()).append(",\"maxY\":").append(main.getMaxHeight())
                .append(",\"dimensions\":[");
            List<String> seen = new ArrayList<>();
            for (World w : Bukkit.getWorlds()) { String d = dimOf(w); if (!seen.contains(d)) seen.add(d); }
            for (int i = 0; i < seen.size(); i++) s.append(i > 0 ? "," : "").append(str(seen.get(i)));
            boolean share = getConfig().getBoolean("share-seed", false);
            s.append("],\"seedShared\":").append(share);
            if (share) s.append(",\"seed\":").append(str(Long.toString(main.getSeed())));
            s.append(",\"players\":").append(getConfig().getBoolean("players", true));
            s.append(",\"gt\":").append(main.getGameTime());   // the world's game time (ticks): the clouds' position
            return s.toString();
        });
    }

    private String playersJson() {
        StringBuilder s = new StringBuilder("{\"players\":[");
        boolean first = true;
        for (Player p : Bukkit.getOnlinePlayers()) {
            var l = p.getLocation();
            s.append(first ? "" : ",").append("{\"name\":").append(str(p.getName())).append(",\"dim\":").append(str(dimOf(p.getWorld())))
                .append(",\"x\":").append(r2(l.getX())).append(",\"y\":").append(r2(l.getY())).append(",\"z\":").append(r2(l.getZ()))
                .append(",\"yaw\":").append(r1(l.getYaw())).append(",\"pitch\":").append(r1(l.getPitch())).append(",\"uuid\":").append(str(p.getUniqueId().toString()));
            if (p.isSneaking()) s.append(",\"sneak\":true");
            // how they move, for the model's pose: flying (legs still), gliding (elytra), swimming, sprinting
            if (p.isFlying()) s.append(",\"fly\":true");
            if (p.isGliding()) s.append(",\"glide\":true");
            if (p.isSwimming()) s.append(",\"swim\":true");
            if (p.isSprinting()) s.append(",\"sprint\":true");
            // the light where their eyes are (sky, block; 0-15), so the page lights the model as the game does: by torches in a cave
            // what they hold in their main hand (its id only), for the page's player card
            var held = p.getInventory().getItemInMainHand().getType();
            if (!held.isAir()) s.append(",\"held\":").append(str(held.getKey().toString()));
            Block eye = p.getEyeLocation().getBlock();
            s.append(",\"light\":[").append(eye.getLightFromSky()).append(',').append(eye.getLightFromBlocks()).append(']');
            var skin = p.getPlayerProfile().getTextures();   // (an offline-mode server's profiles have none: the page uses a default skin)
            if (skin.getSkin() != null) s.append(",\"skin\":").append(str(skin.getSkin().toString())).append(",\"slim\":").append(skin.getSkinModel() == org.bukkit.profile.PlayerTextures.SkinModel.SLIM);
            if (skin.getCape() != null) s.append(",\"cape\":").append(str(skin.getCape().toString()));
            s.append('}');
            first = false;
        }
        return s.append("]}").toString();
    }

    /** The chunks of region (rx, rz) that exist: those in the region file's header plus those loaded now. Edge chunks that
     *  were never finished are among them; a chunk request answers "missing" for those. */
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
        StringBuilder s = new StringBuilder("\"chunks\":[");
        boolean first = true;
        for (int i = 0; i < 1024; i++) if (has[i]) { s.append(first ? "" : ",").append(i); first = false; }
        return s.append("]").toString();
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
    /** A chunk's map summary, zlib-compressed: for each column the block the map shows and its height, biome and water depth.
     *  u8 1; u16 n, n block states (UTF); u16 m, m biomes (UTF); 256 columns (z, then x) of u8 state (255: none), i16 y,
     *  u8 biome, u8 water depth (0-12); u16 k, then k second choices: u8 column, u8 state, i16 y. The first choice is the
     *  highest block; where that's neither solid nor a liquid (grass, flowers, torches: the page may have no colour for
     *  their top), the second is the highest solid or liquid block below it, and the page picks. top: the nether's cut,
     *  where the map starts from the first floor below it (Integer.MAX_VALUE: from the top of the world). */
    private static byte[] summary(ChunkSnapshot s, int minY, int maxY, int top) throws IOException {
        Map<BlockData, Integer> ids = new HashMap<>(); List<String> pal = new ArrayList<>();
        Map<String, Integer> bids = new HashMap<>(); List<String> bpal = new ArrayList<>();
        Map<Biome, String> biomeNames = new HashMap<>();
        int[] st = new int[256], ys = new int[256], bi = new int[256], dep = new int[256];
        List<int[]> alt = new ArrayList<>();
        java.util.function.Function<BlockData, Integer> id = b -> ids.computeIfAbsent(b, k -> { pal.add(k.getAsString()); return pal.size() - 1; });
        for (int z = 0; z < 16; z++) for (int x = 0; x < 16; x++) {
            int i = z * 16 + x, y;
            if (top == Integer.MAX_VALUE) y = Math.min(maxY - 1, s.getHighestBlockYAt(x, z) + 1);
            else {   // the cut: down through what's solid there to the first air, then to the floor below it
                y = Math.max(minY, Math.min(maxY - 1, top));
                while (y > minY && !s.getBlockType(x, y, z).isAir()) y--;
            }
            while (y > minY && s.getBlockType(x, y, z).isAir()) y--;
            org.bukkit.Material m = s.getBlockType(x, y, z);
            if (m.isAir()) { st[i] = 255; ys[i] = y; continue; }
            st[i] = id.apply(s.getBlockData(x, y, z)); ys[i] = y;
            String bn = biomeNames.computeIfAbsent(s.getBiome(x, y, z), SeedcraftLive::biomeName);
            bi[i] = bids.computeIfAbsent(bn, k -> { bpal.add(k); return bpal.size() - 1; });
            if (m == org.bukkit.Material.WATER) { int d = 0; while (d < 12 && y - d >= minY && s.getBlockType(x, y - d, z) == org.bukkit.Material.WATER) d++; dep[i] = d; }
            if (!m.isSolid() && m != org.bukkit.Material.WATER && m != org.bukkit.Material.LAVA) {
                int y2 = y - 1;
                while (y2 > minY) { org.bukkit.Material m2 = s.getBlockType(x, y2, z); if (m2.isSolid() || m2 == org.bukkit.Material.WATER || m2 == org.bukkit.Material.LAVA) break; y2--; }
                alt.add(new int[]{i, id.apply(s.getBlockData(x, y2, z)), y2});
            }
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (DataOutputStream o = new DataOutputStream(new DeflaterOutputStream(bytes))) {
            o.writeByte(1);
            o.writeShort(pal.size()); for (String p : pal) o.writeUTF(p);
            o.writeShort(bpal.size()); for (String p : bpal) o.writeUTF(p);
            for (int i = 0; i < 256; i++) { o.writeByte(st[i] > 254 ? 255 : st[i]); o.writeShort(ys[i]); o.writeByte(bi[i]); o.writeByte(dep[i]); }
            o.writeShort(alt.size());
            for (int[] a : alt) { o.writeByte(a[0]); o.writeByte(a[1] > 254 ? 255 : a[1]); o.writeShort(a[2]); }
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
}
