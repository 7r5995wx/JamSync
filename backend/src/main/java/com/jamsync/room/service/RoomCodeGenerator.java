package com.jamsync.room.service;

import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.Base64;

@Component
public class RoomCodeGenerator {

    private static final char[] CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();
    private static final int RANDOM_PART_LENGTH = 6;

    private final SecureRandom secureRandom = new SecureRandom();

    public String generateRoomCode() {
        StringBuilder sb = new StringBuilder("JAM-");
        for (int i = 0; i < RANDOM_PART_LENGTH; i++) {
            sb.append(CODE_ALPHABET[secureRandom.nextInt(CODE_ALPHABET.length)]);
        }
        return sb.toString();
    }

    public String generateInvitationToken() {
        byte[] bytes = new byte[24];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
