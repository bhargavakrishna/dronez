package com.dronez.common.model;

public record Alert(String id, String droneId, AlertKind kind, Severity severity, String message, Action action) {

    public record Action(String label, Command command) {}
}
