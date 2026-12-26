package com.dronez.gateway.security;

import com.dronez.data.auth.SessionRepository;
import com.dronez.gateway.GatewayProperties;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * Who may call what. The session travels in the Authorization header, never in a cookie, so another website cannot
 * use it: that is why CSRF tokens are off. Site-level access is checked in the queries themselves.
 */
@Configuration(proxyBeanMethods = false)
class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http, SessionRepository sessions, GatewayProperties properties) throws Exception {
        return http
                .csrf(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .cors(c -> c.configurationSource(origins(properties)))
                .headers(h -> h.referrerPolicy(r -> r.policy(ReferrerPolicy.NO_REFERRER)))
                .authorizeHttpRequests(a -> a
                        // The video stream carries a single-use ticket; /ws checks the session in its handshake.
                        .requestMatchers("/api/login", "/api/logout", "/api/video/stream", "/ws", "/healthz", "/actuator/**", "/error").permitAll()
                        .requestMatchers("/api/watchlists/**", "/api/subjects/**", "/api/audit").hasAuthority(Access.ADMINISTER)
                        .requestMatchers("/api/sightings/*/reference").hasAuthority(Access.OPERATE)
                        .requestMatchers(HttpMethod.POST, "/api/sightings/*/review").hasAuthority(Access.OPERATE)
                        .anyRequest().authenticated())
                .exceptionHandling(e -> e
                        .authenticationEntryPoint((req, res, x) -> ApiErrors.write(res, HttpStatus.UNAUTHORIZED, "Sign in required"))
                        .accessDeniedHandler((req, res, x) -> ApiErrors.write(res, HttpStatus.FORBIDDEN, "Your account cannot do this")))
                .addFilterBefore(new RateLimitFilter(properties.proxyHops()), AuthorizationFilter.class)
                .addFilterBefore(new BodyLimitFilter(), AuthorizationFilter.class)
                .addFilterBefore(new SessionFilter(sessions), AuthorizationFilter.class)
                .build();
    }

    private static UrlBasedCorsConfigurationSource origins(GatewayProperties properties) {
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(properties.allowedOrigins());
        cors.setAllowedMethods(List.of("GET", "POST", "DELETE"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type"));
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", cors);
        return source;
    }

    /** Keeps Spring from inventing a default user with a generated password. */
    @Bean
    UserDetailsService noBuiltInUsers() {
        return name -> {
            throw new UsernameNotFoundException("Not used");
        };
    }
}
