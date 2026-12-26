package com.dronez.data.auth;

import com.dronez.common.model.Operator;
import com.dronez.common.model.OperatorRole;

/**
 * Who is asking: resolved from the session on every request, never from anything the client sends.
 *
 * @param centerId null = may see every site of the organisation
 */
public record Caller(String tenantId, Operator operator, String centerId, String centerName, long expiresAt, String tokenHash) {

    public String username() {
        return operator.username();
    }

    /** Admin tools cover the whole organisation, including sites other command centres own. */
    public boolean isOrganisationAdmin() {
        return operator.role() == OperatorRole.ADMIN && centerId == null;
    }

    public String describe() {
        return centerName == null ? operator.displayName() : operator.displayName() + " (" + centerName + ")";
    }
}
