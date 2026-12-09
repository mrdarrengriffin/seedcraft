package dev.seedcraft.live;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.logging.Logger;

/**
 * The plugin's connection to the Seedcraft relay (worker/relay.ts): one secure WebSocket, out from this server, so it needs no
 * open port, certificate or domain. It signs in with the link's secret (the link id is a hash of it), says it decides who
 * may view (each page's sign-in is passed to it), reconnects by itself after a drop (2 s, doubling to a minute), and sends a keepalive every 30 s (answered by
 * the relay without waking it). Plain JDK (java.net.http), no libraries.
 */
final class RelayLink implements WebSocket.Listener {
    static final int REVOKED = 4001, REFUSED = 4003, REPLACED = 4009;

    private final Logger log;
    private final URI uri;
    private final String hello;
    private final Consumer<String> onText;
    private final Runnable onState;
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "Seedcraft relay"); t.setDaemon(true); return t; });
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).executor(timer).build();
    private volatile WebSocket ws;
    private volatile boolean stopped;
    private volatile String problem;
    private CompletableFuture<?> sending = CompletableFuture.completedFuture(null);   // (sends never overlap: one after another)
    private final AtomicLong queued = new AtomicLong();
    private final StringBuilder text = new StringBuilder();
    private int backoff = 2;
    private ScheduledFuture<?> keepalive;

    RelayLink(Logger log, String relayOrigin, String secret, String version, Consumer<String> onText, Runnable onState) {
        this.log = log; this.onText = onText; this.onState = onState;
        String ws = relayOrigin.replaceFirst("^http", "ws").replaceAll("/+$", "");
        this.uri = URI.create(ws + "/api/relay/" + linkId(secret) + "/host");
        // (auth: plugin: the relay asks this plugin about each page signing in, SeedcraftLive.auth)
        this.hello = "{\"t\":\"host\",\"s\":\"" + secret + "\",\"auth\":\"plugin\",\"v\":\"" + version + "\"}";
    }

    boolean connected() { return ws != null; }
    String problem() { return problem; }
    /** Bytes waiting to go out: the plugin answers "busy" instead of queueing more once this is large. */
    long queued() { return queued.get(); }

    void start() { stopped = false; connect(); }

    private void connect() {
        if (stopped) return;
        http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(15)).buildAsync(uri, this).whenComplete((w, e) -> {
            if (e != null) { problem = "can't reach " + uri.getHost() + " (" + rootMessage(e) + ")"; retry(); }
        });
    }
    private void retry() {
        ws = null; onState.run();
        if (stopped) return;
        int s = backoff; backoff = Math.min(60, backoff * 2);
        timer.schedule(this::connect, s * 1000L + ThreadLocalRandom.current().nextInt(1000), TimeUnit.MILLISECONDS);
    }

    @Override public void onOpen(WebSocket w) {
        ws = w; problem = null; backoff = 2;
        sending = CompletableFuture.completedFuture(null); queued.set(0);
        sendText(hello);
        if (keepalive != null) keepalive.cancel(false);
        keepalive = timer.scheduleAtFixedRate(() -> { if (ws == w) sendText("ping"); }, 30, 30, TimeUnit.SECONDS);
        w.request(1);
        onState.run();
    }
    @Override public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
        text.append(data);
        if (last) {
            String s = text.toString(); text.setLength(0);
            if (!s.equals("pong")) try { onText.accept(s); } catch (RuntimeException e) { log.warning("Seedcraft relay: " + e); }
        }
        w.request(1);
        return null;
    }
    @Override public CompletionStage<?> onBinary(WebSocket w, ByteBuffer data, boolean last) { w.request(1); return null; }
    @Override public CompletionStage<?> onClose(WebSocket w, int code, String reason) {
        if (ws != w) return null;
        if (code == REVOKED || code == REFUSED || code == REPLACED) {   // (not to be retried: say why and stay off)
            problem = code == REFUSED ? "the relay refused this link (" + reason + ")" : code == REPLACED ? "another connection took this link over" : "the link was revoked";
            log.warning("Seedcraft relay: " + problem);
            stopped = true;
        } else problem = "disconnected (" + code + (reason.isEmpty() ? "" : ", " + reason) + ")";
        retry();
        return null;
    }
    @Override public void onError(WebSocket w, Throwable e) {
        if (ws != w && ws != null) return;
        problem = "connection lost (" + rootMessage(e) + ")";
        retry();
    }

    void sendText(String s) { send(s.length() * 2L, w -> w.sendText(s, true)); }
    void sendBinary(byte[] b) { send(b.length, w -> w.sendBinary(ByteBuffer.wrap(b), true)); }
    private synchronized void send(long size, java.util.function.Function<WebSocket, CompletableFuture<WebSocket>> op) {
        WebSocket w = ws; if (w == null) return;
        queued.addAndGet(size);
        sending = sending.handle((x, e) -> null).thenCompose(x -> ws == w ? op.apply(w) : CompletableFuture.completedFuture(w))
            .whenComplete((x, e) -> queued.addAndGet(-size));
    }

    /** Ends the link at the relay (every viewer disconnected) and stops. */
    void revoke() {
        WebSocket w = ws;
        if (w != null) { sendText("{\"t\":\"revoke\"}"); sending.handle((x, e) -> w.sendClose(1000, "revoked")); }
        stop(false);
    }
    void stop(boolean close) {
        stopped = true;
        WebSocket w = ws; ws = null;
        if (w != null && close) { try { w.sendClose(1000, "plugin stopped").get(2, TimeUnit.SECONDS); } catch (Exception ignored) { } w.abort(); }
        timer.schedule(() -> { timer.shutdownNow(); http.shutdownNow(); }, close ? 0 : 2, TimeUnit.SECONDS);
    }

    // ---- ids and secrets --------------------------------------------------------------------------------------------------
    static String random(int bytes) {
        byte[] b = new byte[bytes]; new SecureRandom().nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }
    /** The link id: the first 16 bytes of the secret's SHA-256, base64url (the relay checks the same). */
    static String linkId(String secret) {
        byte[] h = sha256(secret);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(java.util.Arrays.copyOf(h, 16));
    }
    static byte[] sha256(String s) {
        try { return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)); }
        catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
    private static String rootMessage(Throwable e) { while (e.getCause() != null) e = e.getCause(); return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(); }
}
