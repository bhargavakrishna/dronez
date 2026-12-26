package com.dronez.common;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;

/**
 * The caller's address, for counting. One IPv6 customer has a whole /64 network, so it counts as one. Only entries added by our own proxies count; the rest is
 * whatever the client claims.
 */
public final class ClientAddress {
    private ClientAddress() {}

    public static String of(String direct, String forwardedFor, int proxyHops) {
        if (proxyHops == 0 || forwardedFor == null) return network(direct);
        List<String> hops = Arrays.stream(forwardedFor.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
        return network(hops.isEmpty() ? direct : hops.get(Math.max(0, hops.size() - proxyHops)));
    }

    private static String network(String address) {
        if (address.indexOf(':') < 0) return address;
        try {
            // With a colon in it this is never looked up as a name.
            byte[] ip = InetAddress.getByName(address).getAddress();
            return ip.length == 16 ? HexFormat.of().formatHex(ip, 0, 8) + "::/64" : InetAddress.getByAddress(ip).getHostAddress();
        } catch (UnknownHostException e) {
            return address;
        }
    }
}
