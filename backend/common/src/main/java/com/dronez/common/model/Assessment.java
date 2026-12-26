package com.dronez.common.model;

import java.util.List;

/** What the vision model said about a picture. Advisory; it never identifies anyone. */
public record Assessment(boolean usable, boolean realPerson, List<String> issues, String scene, String model) {}
