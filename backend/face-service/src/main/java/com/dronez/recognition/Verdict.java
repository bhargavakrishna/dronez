package com.dronez.recognition;

import com.dronez.data.face.GalleryHit;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

/** What several looks at one face add up to. */
record Verdict(GalleryHit hit, boolean matched, List<Look> agreeing) {
    static final int MIN_LOOKS = 3;
    /** Share of the looks that must name the same person. */
    private static final double MIN_AGREEMENT = 0.6;

    /** Empty = not enough looks yet, or nobody enrolled to compare with. */
    static Optional<Verdict> of(List<Look> looks, double threshold) {
        if (looks.size() < MIN_LOOKS) return Optional.empty();
        Map<String, List<Look>> votes = looks.stream().filter(l -> l.hit() != null)
                .collect(Collectors.groupingBy(l -> l.hit().subjectId()));
        return votes.values().stream().max(Comparator.comparingInt(List::size)).map(agreeing -> {
            GalleryHit named = agreeing.getFirst().hit();
            double similarity = agreeing.stream().mapToDouble(l -> l.hit().similarity()).average().orElse(0);
            boolean matched = agreeing.size() >= MIN_LOOKS && agreeing.size() >= looks.size() * MIN_AGREEMENT && similarity >= threshold;
            return new Verdict(new GalleryHit(named.subjectId(), named.list(), similarity), matched, agreeing);
        });
    }

    Look best() {
        return agreeing.stream().max(Comparator.comparingDouble(Look::quality)).orElseThrow();
    }
}
