package com.dronez.data.site;

import com.dronez.common.model.GeoPosition;
import com.dronez.common.model.LatLon;

public record SiteInfo(String id, String name, String description, String missionKind, String missionLabel,
                       double lat, double lon, int geofenceM) {

    public LatLon location() {
        return new LatLon(lat, lon);
    }

    public GeoPosition base() {
        return new GeoPosition(lat, lon, 0.0);
    }
}
