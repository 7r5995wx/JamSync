package com.jamsync.common.validation;

import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;

import java.util.regex.Pattern;

public class RoomCodeValidator implements ConstraintValidator<ValidRoomCode, String> {

    private static final Pattern ROOM_CODE_PATTERN = Pattern.compile("^[A-Z0-9-]{6,16}$");

    @Override
    public boolean isValid(String value, ConstraintValidatorContext context) {
        if (value == null || value.isBlank()) {
            return true; // Allow @NotBlank to handle empty checks when required
        }
        return ROOM_CODE_PATTERN.matcher(value.trim().toUpperCase()).matches();
    }
}
