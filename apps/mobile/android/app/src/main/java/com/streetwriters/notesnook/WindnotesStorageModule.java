// SPDX-License-Identifier: GPL-3.0-or-later
package com.streetwriters.notesnook;

import android.util.Base64;
import com.facebook.react.bridge.*;
import com.jcraft.jsch.*;
import org.apache.commons.net.ftp.*;
import org.json.JSONArray;
import java.io.*;
import java.net.URI;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.*;
import java.security.cert.X509Certificate;

public final class WindnotesStorageModule extends ReactContextBaseJavaModule {
    private static final int TIMEOUT = 25000;
    private static final int LIMIT = 128_000_000;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    public WindnotesStorageModule(ReactApplicationContext context) { super(context); }
    @Override public String getName() { return "WindnotesStorage"; }
    @Override public void invalidate() { io.shutdownNow(); super.invalidate(); }

    @ReactMethod public void operate(String protocol, String url, String username, String password,
                                    String fingerprint, String operation, String path, String value, Promise promise) {
        io.execute(() -> {
            try {
                URI uri = new URI(url);
                if (!protocol.equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null ||
                    uri.getQuery() != null || uri.getFragment() != null || uri.getPort() > 65535 || uri.getPort() == 0)
                    throw new IOException("Enter a storage URL without embedded credentials, query, or fragment.");
                if (username.matches("(?s).*[\\r\\n\\x00].*") || password.matches("(?s).*[\\r\\n\\x00].*"))
                    throw new IOException("Invalid storage credentials.");
                String base = clean(uri.getPath());
                String relative = clean(path);
                String remote = "/" + base + (!base.isEmpty() && !relative.isEmpty() ? "/" : "") + relative;
                switch (protocol) {
                    case "ftp": case "ftps":
                        promise.resolve(ftp(protocol.equals("ftps"), uri, username, password, operation, remote, value)); break;
                    case "sftp":
                        promise.resolve(sftp(uri, username, password, fingerprint, operation, remote, value)); break;
                    default: throw new IOException("Unsupported storage protocol.");
                }
            } catch (Exception error) { promise.reject("WINDNOTES_STORAGE", error.getMessage(), error); }
        });
    }

    private static String clean(String value) throws IOException {
        if (value == null) return "";
        String path = value.replaceAll("^/+|/+$", "");
        if (!path.isEmpty()) for (String part : path.split("/", -1)) if (!safeName(part)) throw new IOException("Invalid remote path.");
        return path;
    }
    private static boolean safeName(String name) { return name.matches("[A-Za-z0-9_.-]+") && !name.equals(".") && !name.equals(".."); }
    private static String parent(String path) { return path.substring(0, Math.max(1, path.lastIndexOf('/'))); }
    private static String basename(String path) { return path.substring(path.lastIndexOf('/') + 1); }
    private static String failure(FTPClient client) { return "FTP server returned status " + client.getReplyCode() + "."; }
    private static int limit(String path) { return path.endsWith("/notes-vault-key.json") ? 8192 : LIMIT; }
    private static String download(InputStream stream, String path) throws IOException {
        try (InputStream input = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (out.size() > limit(path) - count) throw new IOException("Remote file exceeds the download limit.");
                out.write(buffer, 0, count);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static final class VerifiedFtpsClient extends FTPSClient {
        VerifiedFtpsClient(boolean implicit) throws Exception {
            super("TLS", implicit);
            TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init((java.security.KeyStore) null);
            X509TrustManager system = null;
            for (TrustManager manager : factory.getTrustManagers()) if (manager instanceof X509TrustManager) system = (X509TrustManager) manager;
            if (system == null) throw new SSLException("System TLS trust anchors are unavailable.");
            X509TrustManager delegate = system;
            setTrustManager(new X509TrustManager() {
                private byte[] serverCertificate;
                @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws java.security.cert.CertificateException {
                    delegate.checkClientTrusted(chain, authType);
                }
                @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws java.security.cert.CertificateException {
                    delegate.checkServerTrusted(chain, authType);
                    if (chain == null || chain.length == 0) throw new java.security.cert.CertificateException("FTPS server sent no certificate.");
                    synchronized (this) {
                        try {
                            byte[] current = MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                            if (serverCertificate == null) serverCertificate = current;
                            else if (!MessageDigest.isEqual(serverCertificate, current))
                                throw new java.security.cert.CertificateException("FTPS data channel certificate differs from the authenticated control channel.");
                        } catch (java.security.cert.CertificateEncodingException error) {
                            throw new java.security.cert.CertificateException("Could not verify FTPS certificate.", error);
                        } catch (java.security.NoSuchAlgorithmException error) {
                            throw new java.security.cert.CertificateException("SHA-256 is unavailable.", error);
                        }
                    }
                }
                @Override public X509Certificate[] getAcceptedIssuers() { return delegate.getAcceptedIssuers(); }
            });
            setEndpointCheckingEnabled(true);
        }
    }

    private static FTPFile[] ftpList(FTPClient client, String path) throws IOException {
        FTPFile[] files = client.listFiles(path);
        if (!FTPReply.isPositiveCompletion(client.getReplyCode())) throw new IOException(failure(client));
        return files;
    }
    private static FTPFile ftpEntry(FTPClient client, String path) throws IOException {
        if ("/".equals(path)) throw new IOException("Cannot inspect the storage root as a file.");
        String dir = parent(path);
        for (FTPFile file : ftpList(client, dir)) if (basename(path).equals(file.getName())) return file;
        return null;
    }
    // Prove absence using successful parent listings, not an ambiguous FTP 550 reply.
    private static boolean ftpExists(FTPClient client, String path) throws IOException {
        if ("/".equals(path)) return true;
        FTPFile current = null;
        String dir = "/";
        for (String part : path.substring(1).split("/")) {
            if (current != null && !current.isDirectory()) throw new IOException("Remote path is not a directory.");
            current = null;
            for (FTPFile file : ftpList(client, dir)) if (part.equals(file.getName())) { current = file; break; }
            if (current == null) return false;
            dir = dir.equals("/") ? dir + part : dir + "/" + part;
        }
        return true;
    }
    private static String ftp(boolean secure, URI uri, String username, String password, String op, String path, String value) throws Exception {
        boolean implicit = secure && uri.getPort() == 990;
        FTPClient client = secure ? new VerifiedFtpsClient(implicit) : new FTPClient();
        try {
            client.setConnectTimeout(TIMEOUT);
            client.setDefaultTimeout(TIMEOUT);
            client.setDataTimeout(TIMEOUT);
            client.setControlEncoding("UTF-8");
            client.setIpAddressFromPasvResponse(false);
            client.setUseEPSVwithIPv4(true);
            client.connect(uri.getHost(), uri.getPort() < 0 ? 21 : uri.getPort());
            if (!FTPReply.isPositiveCompletion(client.getReplyCode()) || !client.login(username, password)) throw new IOException(failure(client));
            if (secure) { ((FTPSClient) client).execPBSZ(0); ((FTPSClient) client).execPROT("P"); }
            client.enterLocalPassiveMode();
            if (!client.setFileType(FTP.BINARY_FILE_TYPE)) throw new IOException(failure(client));
            switch (op) {
                case "list": {
                    JSONArray names = new JSONArray();
                    for (FTPFile file : ftpList(client, path)) if (file.isFile() && safeName(file.getName())) names.put(file.getName());
                    return names.toString();
                }
                case "read": {
                    InputStream stream = client.retrieveFileStream(path);
                    if (stream == null) {
                        if (client.getReplyCode() == 550 && !ftpExists(client, path)) return null;
                        throw new IOException(failure(client));
                    }
                    String body = download(stream, path);
                    if (!client.completePendingCommand()) throw new IOException(failure(client));
                    return body;
                }
                case "mkdir": {
                    if (!client.makeDirectory(path)) {
                        FTPFile entry = ftpEntry(client, path);
                        if (entry == null || !entry.isDirectory()) throw new IOException("Could not create the remote directory.");
                    }
                    return "true";
                }
                case "delete":
                    if (!client.deleteFile(path) && !((client.getReplyCode() == 550) && !ftpExists(client, path))) throw new IOException(failure(client));
                    return "true";
                case "write": case "write-new":
                    return ftpWrite(client, path, value, op.equals("write-new"));
                default: throw new IOException("Unsupported FTP operation.");
            }
        } finally { if (client.isConnected()) client.disconnect(); }
    }
    private static String ftpWrite(FTPClient client, String path, String value, boolean exclusive) throws IOException {
        String lock = path + ".windnotes-lock";
        if (exclusive && !client.makeDirectory(lock)) {
            if (ftpEntry(client, path) != null) return "false";
            throw new IOException("Remote write is locked. Retry; after an interrupted upload a stale .windnotes-lock directory may need removal.");
        }
        String temp = path + ".upload-" + UUID.randomUUID();
        boolean published = false;
        try {
            if (exclusive && ftpEntry(client, path) != null) return "false";
            if (!client.storeFile(temp, new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8)))) throw new IOException(failure(client));
            if (exclusive && ftpEntry(client, path) != null) return "false";
            if (!client.rename(temp, path)) throw new IOException(failure(client));
            published = true;
            return "true";
        } finally {
            try { if (!published) client.deleteFile(temp); } finally { if (exclusive) client.removeDirectory(lock); }
        }
    }

    private static final class PinnedHost implements HostKeyRepository {
        private final String expected;
        PinnedHost(String expected) { this.expected = expected; }
        @Override public int check(String host, byte[] key) {
            try {
                String actual = "SHA256:" + Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(key), Base64.NO_WRAP | Base64.NO_PADDING);
                return expected.equals(actual) ? OK : CHANGED;
            } catch (Exception error) { return CHANGED; }
        }
        @Override public void add(HostKey key, UserInfo info) {}
        @Override public void remove(String host, String type) {}
        @Override public void remove(String host, String type, byte[] key) {}
        @Override public String getKnownHostsRepositoryID() { return "WindNotes pinned host"; }
        @Override public HostKey[] getHostKey() { return new HostKey[0]; }
        @Override public HostKey[] getHostKey(String host, String type) { return getHostKey(); }
    }
    private static SftpATTRS sftpStat(ChannelSftp channel, String path) throws SftpException {
        try { return channel.lstat(path); }
        catch (SftpException error) { if (error.id == ChannelSftp.SSH_FX_NO_SUCH_FILE) return null; throw error; }
    }
    private static String sftp(URI uri, String username, String password, String fingerprint, String op, String path, String value) throws Exception {
        if (!fingerprint.matches("SHA256:[A-Za-z0-9+/]{43}")) throw new IOException("Enter the OpenSSH SHA256 host fingerprint from your storage administrator.");
        Session session = new JSch().getSession(username, uri.getHost(), uri.getPort() < 0 ? 22 : uri.getPort());
        session.setHostKeyRepository(new PinnedHost(fingerprint));
        session.setConfig("StrictHostKeyChecking", "yes");
        session.setConfig("PreferredAuthentications", "password,keyboard-interactive");
        session.setPassword(password);
        ChannelSftp channel = null;
        try {
            session.setTimeout(TIMEOUT);
            session.connect(TIMEOUT);
            channel = (ChannelSftp) session.openChannel("sftp");
            channel.connect(TIMEOUT);
            switch (op) {
                case "list": {
                    JSONArray names = new JSONArray();
                    for (ChannelSftp.LsEntry entry : channel.ls(path))
                        if (!entry.getAttrs().isDir() && !entry.getAttrs().isLink() && safeName(entry.getFilename())) names.put(entry.getFilename());
                    return names.toString();
                }
                case "read":
                    try { return download(channel.get(path), path); }
                    catch (SftpException error) { if (error.id == ChannelSftp.SSH_FX_NO_SUCH_FILE) return null; throw error; }
                case "mkdir":
                    try { channel.mkdir(path); }
                    catch (SftpException error) {
                        SftpATTRS existing = sftpStat(channel, path);
                        if (existing == null || !existing.isDir()) throw error;
                    }
                    return "true";
                case "delete":
                    try { channel.rm(path); }
                    catch (SftpException error) { if (error.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw error; }
                    return "true";
                case "write": case "write-new":
                    return sftpWrite(channel, path, value, op.equals("write-new"));
                default: throw new IOException("Unsupported SFTP operation.");
            }
        } finally { if (channel != null) channel.disconnect(); session.disconnect(); }
    }
    private static String sftpWrite(ChannelSftp channel, String path, String value, boolean exclusive) throws Exception {
        String lock = path + ".windnotes-lock";
        if (exclusive) {
            try { channel.mkdir(lock); }
            catch (SftpException error) {
                if (sftpStat(channel, path) != null) return "false";
                throw new IOException("Could not lock the remote file for writing. Check permissions or retry.", error);
            }
        }
        String temp = path + ".upload-" + UUID.randomUUID();
        boolean published = false;
        try {
            if (exclusive && sftpStat(channel, path) != null) return "false";
            channel.put(new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8)), temp);
            if (exclusive && sftpStat(channel, path) != null) return "false";
            channel.rename(temp, path);
            published = true;
            return "true";
        } finally {
            if (!published) try { channel.rm(temp); } catch (SftpException ignored) {}
            if (exclusive) try { channel.rmdir(lock); } catch (SftpException ignored) {}
        }
    }
}
