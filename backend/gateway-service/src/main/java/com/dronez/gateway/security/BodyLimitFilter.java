package com.dronez.gateway.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/** Small requests everywhere, except those that carry a picture. Holds even when the sender does not state a length. */
class BodyLimitFilter extends OncePerRequestFilter {
    private static final long SMALL = 16 * 1024;
    private static final long PHOTO = 8 * 1024 * 1024 + 4096;

    /** Enrolment, and looking for people in a video picture. */
    private static final Pattern PICTURES = Pattern.compile("/api/subjects(/find)?");

    static class TooLargeException extends IOException {
        TooLargeException() {
            super("Request too large");
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        long limit = PICTURES.matcher(request.getServletPath()).matches() ? PHOTO : SMALL;
        if (request.getContentLengthLong() > limit) {
            ApiErrors.write(response, HttpStatus.CONTENT_TOO_LARGE, "Request too large");
            return;
        }
        chain.doFilter(new HttpServletRequestWrapper(request) {
            private ServletInputStream limited;

            @Override
            public ServletInputStream getInputStream() throws IOException {
                if (limited == null) limited = new Limited(super.getInputStream(), limit);
                return limited;
            }
        }, response);
    }

    private static final class Limited extends ServletInputStream {
        private final ServletInputStream in;
        private long left;

        Limited(ServletInputStream in, long limit) {
            this.in = in;
            this.left = limit;
        }

        private int count(int n) throws IOException {
            left -= Math.max(0, n);
            if (left < 0) throw new TooLargeException();
            return n;
        }

        @Override
        public int read() throws IOException {
            int b = in.read();
            count(b < 0 ? 0 : 1);
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            return count(in.read(b, off, len));
        }

        @Override
        public boolean isFinished() {
            return in.isFinished();
        }

        @Override
        public boolean isReady() {
            return in.isReady();
        }

        @Override
        public void setReadListener(ReadListener listener) {
            in.setReadListener(listener);
        }
    }
}
