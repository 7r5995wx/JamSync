import test from "node:test";
import assert from "node:assert/strict";
import { ApiClientError, formatClientError, parseApiErrorPayload } from "../src/lib/api";
import {
  mapRegistrationApiError,
  validateEmail,
  validatePassword,
  validateRegisterForm,
  validateUsername,
  validateUsernameLive,
} from "../src/lib/validation";

test("validateUsername rejects spaces, short/long lengths, and disallowed characters matching backend", () => {
  assert.equal(validateUsername("Bb N"), "Username cannot contain spaces.");
  assert.equal(validateUsername(" dj_mid"), "Username cannot contain spaces.");
  assert.equal(validateUsername("dj_mid "), "Username cannot contain spaces.");
  assert.equal(validateUsername("   "), "Username is required.");
  assert.equal(validateUsername(""), "Username is required.");
  assert.equal(validateUsername("ab"), "Username must be between 3 and 50 characters.");
  assert.equal(validateUsername("a".repeat(51)), "Username must be between 3 and 50 characters.");
  assert.equal(
    validateUsername("bad@name"),
    "Username may only contain letters, numbers, underscores, dots, and hyphens."
  );

  // Valid usernames matching ^[a-zA-Z0-9_.-]+$
  assert.equal(validateUsername("dj_midnight"), null);
  assert.equal(validateUsername("host-1.user"), null);
  assert.equal(validateUsername("abc"), null);
  assert.equal(validateUsername("A".repeat(50)), null);
});

test("validateUsernameLive surfaces whitespace immediately and clears error when corrected", () => {
  // Partial short prefix before blur/submit shouldn't nag while typing
  assert.equal(validateUsernameLive("d", false), null);
  assert.equal(validateUsernameLive("Bb ", false), "Username cannot contain spaces.");
  assert.equal(validateUsernameLive("Bb N", false), "Username cannot contain spaces.");

  // Correcting input clears the error immediately
  assert.equal(validateUsernameLive("Bb_N", true), null);

  // After a submit/blur error on too-short input, reaching 3 valid chars clears it
  assert.equal(validateUsernameLive("dj", true), "Username must be between 3 and 50 characters.");
  assert.equal(validateUsernameLive("djm", true), null);
});

test("validateRegisterForm checks username, email, and password cohesively", () => {
  const invalid = validateRegisterForm({
    username: "Bb N",
    email: "not-an-email",
    password: "short",
  });
  assert.equal(invalid.username, "Username cannot contain spaces.");
  assert.equal(invalid.email, "Please enter a valid email address.");
  assert.equal(invalid.password, "Password must be between 8 and 100 characters.");

  const valid = validateRegisterForm({
    username: "dj_midnight.1-a",
    email: "dj@example.com",
    password: "Password123!",
  });
  assert.deepEqual(valid, {});
  assert.equal(validateEmail("dj@example.com"), null);
  assert.equal(validatePassword("Password123!"), null);
});

test("parseApiErrorPayload and mapRegistrationApiError unpack Spring Boot fieldErrors cleanly", () => {
  const springValidationPayload = {
    success: false,
    errorCode: "VALIDATION_ERROR",
    message: "Request validation failed",
    path: "/api/v1/auth/register",
    fieldErrors: {
      username: "Username may only contain letters, numbers, underscores, dots, and hyphens",
    },
    correlationId: "corr-reg-1",
  };

  const apiErr = parseApiErrorPayload(400, springValidationPayload, "corr-reg-1");
  assert.ok(apiErr instanceof ApiClientError);
  assert.equal(apiErr.errorCode, "VALIDATION_ERROR");
  assert.equal(
    apiErr.fieldErrors?.username,
    "Username may only contain letters, numbers, underscores, dots, and hyphens"
  );
  // Summary message avoids generic "Request validation failed"
  assert.match(apiErr.message, /Username may only contain/);
  assert.match(formatClientError(apiErr, "Fallback"), /Username may only contain.*\(Ref: corr-reg-1\)/);

  const mappedValidation = mapRegistrationApiError(apiErr);
  assert.equal(
    mappedValidation.fieldErrors.username,
    "Username may only contain letters, numbers, underscores, dots, and hyphens"
  );
  assert.equal(mappedValidation.formError, null);

  // Conflict responses map to exact field
  const usernameTaken = mapRegistrationApiError(
    parseApiErrorPayload(409, {
      errorCode: "USERNAME_TAKEN",
      message: "Username is already taken",
    })
  );
  assert.equal(usernameTaken.fieldErrors.username, "Username is already taken");
  assert.equal(usernameTaken.formError, null);

  const emailTaken = mapRegistrationApiError(
    parseApiErrorPayload(409, {
      errorCode: "EMAIL_TAKEN",
      message: "Email is already registered",
    })
  );
  assert.equal(emailTaken.fieldErrors.email, "Email is already registered");
  assert.equal(emailTaken.formError, null);

  // Unexpected 500 or empty validation preserves safe fallback
  const serverErr = mapRegistrationApiError(
    parseApiErrorPayload(500, {
      errorCode: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
    })
  );
  assert.deepEqual(serverErr.fieldErrors, {});
  assert.equal(serverErr.formError, "An unexpected error occurred");
});
