package com.dronez.gateway.security;

import com.dronez.common.Tokens;
import com.dronez.common.model.OperatorRole;
import com.dronez.data.auth.Caller;
import com.dronez.data.auth.SessionRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/** Looks the session up on every request, so a disabled user or a changed role counts at once. */
class SessionFilter extends OncePerRequestFilter {
    private final SessionRepository sessions;

    SessionFilter(SessionRepository sessions) {
        this.sessions = sessions;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        String token = Tokens.bearer(request.getHeader(HttpHeaders.AUTHORIZATION));
        if (token != null) sessions.resolve(Tokens.hash(token)).ifPresent(SessionFilter::signIn);
        chain.doFilter(request, response);
    }

    private static void signIn(Caller caller) {
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(caller, null, AuthorityUtils.createAuthorityList(authorities(caller))));
        SecurityContextHolder.setContext(context);
    }

    private static List<String> authorities(Caller caller) {
        if (caller.isOrganisationAdmin()) return List.of(Access.OPERATE, Access.ADMINISTER);
        return caller.operator().role() == OperatorRole.VIEWER ? List.of() : List.of(Access.OPERATE);
    }
}
