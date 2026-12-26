package com.dronez.data;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

/** Accepts the usual {@code postgres://user:password@host:port/db} form, or a plain JDBC address. */
record DatabaseUrl(String jdbcUrl, String username, String password) {

    static DatabaseUrl parse(String url) {
        if (url.startsWith("jdbc:")) return new DatabaseUrl(url, null, null);
        try {
            URI uri = URI.create(url);
            String[] user = uri.getRawUserInfo() == null ? new String[0] : uri.getRawUserInfo().split(":", 2);
            String query = uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery();
            int port = uri.getPort() < 0 ? 5432 : uri.getPort();
            return new DatabaseUrl("jdbc:postgresql://" + uri.getHost() + ":" + port + uri.getRawPath() + query,
                    user.length > 0 ? decode(user[0]) : null, user.length > 1 ? decode(user[1]) : null);
        } catch (IllegalArgumentException e) {
            // The original message quotes the address, password included.
            throw new IllegalArgumentException("A database address is not valid. Use postgres://user:password@host:port/database");
        }
    }

    private static String decode(String s) {
        return URLDecoder.decode(s.replace("+", "%2B"), StandardCharsets.UTF_8);
    }

    @Override
    public String toString() {
        return "DatabaseUrl[hidden]";
    }
}
