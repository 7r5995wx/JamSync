package com.jamsync.common.exception;

import org.springframework.http.HttpStatus;

public class InvalidRoomStateException extends ApiException {
    public InvalidRoomStateException(String message) {
        super(HttpStatus.CONFLICT, "INVALID_ROOM_STATE", message);
    }
}
