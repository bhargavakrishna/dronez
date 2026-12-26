package com.dronez.gateway.security;

import com.dronez.common.Json;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/** Every failure as {@code {"error": "..."}}, without internal details. */
@RestControllerAdvice
class ApiErrors {
    private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

    static void write(HttpServletResponse response, HttpStatus status, String message) throws IOException {
        response.setStatus(status.value());
        response.setContentType("application/json");
        response.getOutputStream().write(Json.bytes(Map.of("error", message)));
    }

    private static ResponseEntity<Map<String, String>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> known(ApiException e) {
        return error(e.status(), e.getMessage());
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> invalid(MethodArgumentNotValidException e) {
        String field = e.getBindingResult().getFieldErrors().stream().map(f -> f.getField()).sorted().findFirst().orElse(null);
        return error(HttpStatus.BAD_REQUEST, field == null ? "Invalid request" : "Invalid request: check \"" + field + "\"");
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> unreadable(HttpMessageNotReadableException e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof BodyLimitFilter.TooLargeException) return error(HttpStatus.CONTENT_TOO_LARGE, "Request too large");
        }
        return error(HttpStatus.BAD_REQUEST, "Invalid request");
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> mistyped(MethodArgumentTypeMismatchException e) {
        return error(HttpStatus.BAD_REQUEST, "Invalid request: check \"" + e.getName() + "\"");
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> missing(NoResourceFoundException e) {
        return error(HttpStatus.NOT_FOUND, "Not found");
    }

    /** The viewer closed the page: nobody is left to tell. */
    @ExceptionHandler
    void gone(AsyncRequestNotUsableException e) {
        log.debug("Client left");
    }

    @ExceptionHandler
    ResponseEntity<Map<String, String>> unexpected(Exception e) {
        if (e instanceof ErrorResponse known && known.getStatusCode().is4xxClientError()) {
            return ResponseEntity.status(known.getStatusCode()).body(Map.of("error", "Request failed"));
        }
        log.error("Request failed", e);
        return error(HttpStatus.INTERNAL_SERVER_ERROR, "Request failed");
    }
}
