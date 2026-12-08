export type FieldErrors = Record<string, string>;

export interface RegisterFormValues {
  username: string;
  email: string;
  password: string;
}

export interface RegisterFieldErrors {
  username?: string;
  email?: string;
  password?: string;
}

/** Matches backend RegisterRequest @Pattern(regexp = "^[a-zA-Z0-9_.-]+$") */
export const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]+$/;
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 50;
export const EMAIL_MAX_LENGTH = 255;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

/**
 * Validates username against backend RegisterRequest constraints without trimming spaces away,
 * because backend @Pattern rejects any leading, trailing, or internal whitespace.
 */
export function validateUsername(raw: string): string | null {
  if (!raw || raw.trim().length === 0) {
    return "Username is required.";
  }
  if (/\s/.test(raw)) {
    return "Username cannot contain spaces.";
  }
  if (raw.length < USERNAME_MIN_LENGTH || raw.length > USERNAME_MAX_LENGTH) {
    return `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`;
  }
  if (!USERNAME_PATTERN.test(raw)) {
    return "Username may only contain letters, numbers, underscores, dots, and hyphens.";
  }
  return null;
}

/**
 * Live-typing username check: surfaces whitespace and invalid-character errors immediately
 * without nagging about minimum length before blur or submit.
 */
export function validateUsernameLive(raw: string, currentlyHasError: boolean): string | null {
  if (!raw) {
    return currentlyHasError ? "Username is required." : null;
  }
  if (/\s/.test(raw)) {
    return "Username cannot contain spaces.";
  }
  if (!USERNAME_PATTERN.test(raw)) {
    return "Username may only contain letters, numbers, underscores, dots, and hyphens.";
  }
  if (raw.length > USERNAME_MAX_LENGTH) {
    return `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`;
  }
  if (currentlyHasError && raw.length < USERNAME_MIN_LENGTH) {
    return `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`;
  }
  return null;
}

export function validateEmail(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Email is required.";
  }
  if (trimmed.length > EMAIL_MAX_LENGTH) {
    return `Email must be ${EMAIL_MAX_LENGTH} characters or fewer.`;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return "Please enter a valid email address.";
  }
  return null;
}

export function validatePassword(raw: string): string | null {
  if (!raw || raw.trim().length === 0) {
    return "Password is required.";
  }
  if (raw.length < PASSWORD_MIN_LENGTH || raw.length > PASSWORD_MAX_LENGTH) {
    return `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return null;
}

export function validateRegisterForm(values: RegisterFormValues): RegisterFieldErrors {
  const errors: RegisterFieldErrors = {};
  const usernameError = validateUsername(values.username);
  if (usernameError) errors.username = usernameError;

  const emailError = validateEmail(values.email);
  if (emailError) errors.email = emailError;

  const passwordError = validatePassword(values.password);
  if (passwordError) errors.password = passwordError;

  return errors;
}

/**
 * Maps known registration API validation and conflict errors onto form fields while preserving
 * a safe top-level fallback banner message for non-field failures.
 */
export function mapRegistrationApiError(err: {
  errorCode?: string;
  message?: string;
  fieldErrors?: FieldErrors;
}): {
  fieldErrors: RegisterFieldErrors;
  formError: string | null;
} {
  const mappedFields: RegisterFieldErrors = {};
  if (err.fieldErrors) {
    if (err.fieldErrors.username) mappedFields.username = err.fieldErrors.username;
    if (err.fieldErrors.email) mappedFields.email = err.fieldErrors.email;
    if (err.fieldErrors.password) mappedFields.password = err.fieldErrors.password;
  }

  if (err.errorCode === "USERNAME_TAKEN" && !mappedFields.username) {
    mappedFields.username = err.message || "Username is already taken.";
  } else if (err.errorCode === "EMAIL_TAKEN" && !mappedFields.email) {
    mappedFields.email = err.message || "Email is already registered.";
  }

  const hasFieldError = Boolean(mappedFields.username || mappedFields.email || mappedFields.password);
  if (hasFieldError) {
    return { fieldErrors: mappedFields, formError: null };
  }

  const fallback =
    err.message && err.message !== "Request validation failed" && err.message !== "Constraint validation failed"
      ? err.message
      : "Unable to create account. Please check your details and try again.";

  return { fieldErrors: {}, formError: fallback };
}
