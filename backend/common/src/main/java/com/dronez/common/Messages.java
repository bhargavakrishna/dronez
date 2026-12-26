package com.dronez.common;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.hibernate.validator.messageinterpolation.ParameterMessageInterpolator;
import tools.jackson.core.JacksonException;

import java.util.Optional;
import java.util.Set;

/** Reads JSON from outside: malformed, unknown or out-of-range input all come back as "invalid". */
public final class Messages {
    private static final Validator VALIDATOR = Validation.byDefaultProvider().configure()
            .messageInterpolator(new ParameterMessageInterpolator()).buildValidatorFactory().getValidator();

    private Messages() {}

    /** Empty when the message is not acceptable. The reason is for logs only and never holds the content. */
    public static <T> Optional<T> parse(String json, Class<T> type) {
        try {
            T value = Json.read(json, type);
            return value != null && VALIDATOR.validate(value).isEmpty() ? Optional.of(value) : Optional.empty();
        } catch (JacksonException e) {
            return Optional.empty();
        }
    }

    /** Throws {@link ConstraintViolationException} naming the bad fields. */
    public static <T> T check(T value) {
        Set<ConstraintViolation<T>> problems = VALIDATOR.validate(value);
        if (!problems.isEmpty()) throw new ConstraintViolationException(problems);
        return value;
    }
}
