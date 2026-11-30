import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { apiFetch } from './api';

export interface BiometricCapability {
  supported: boolean;
  platformAvailable: boolean;
  inIframe: boolean;
  reason?: string;
}

export async function detectBiometricCapability(): Promise<BiometricCapability> {
  const supported = browserSupportsWebAuthn();
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (!supported) {
    return {
      supported: false,
      platformAvailable: false,
      inIframe,
      reason: 'WebAuthn biometric authentication is not supported in this browser or non-HTTPS context.',
    };
  }
  let platformAvailable = false;
  try {
    platformAvailable = await platformAuthenticatorIsAvailable();
  } catch {
    platformAvailable = false;
  }
  return {
    supported: true,
    platformAvailable,
    inIframe,
  };
}

function formatWebAuthnError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'NotAllowedError') {
      return 'Biometric prompt was cancelled, timed out, or blocked by an embedded iframe policy. If using an embedded preview, open the app directly in a standalone HTTPS tab to use Touch ID, Face ID, or Windows Hello.';
    }
    if (err.name === 'SecurityError') {
      return 'Security policy blocked WebAuthn in this frame. Open the application URL directly in a top-level browser tab to use biometrics.';
    }
    if (err.name === 'InvalidStateError') {
      return 'This device authenticator is already registered for your account.';
    }
    return err.message;
  }
  return 'Biometric authentication failed.';
}

export async function enrollBiometricPasskey(label: string) {
  const { options } = await apiFetch<{ options: PublicKeyCredentialCreationOptionsJSON }>(
    '/api/auth/webauthn/register-options',
    { method: 'POST', body: JSON.stringify({}) }
  );

  let attestation;
  try {
    attestation = await startRegistration({ optionsJSON: options });
  } catch (err) {
    throw new Error(formatWebAuthnError(err));
  }

  return apiFetch<{ verified: boolean; user: unknown }>('/api/auth/webauthn/register-verify', {
    method: 'POST',
    body: JSON.stringify({ response: attestation, label }),
  });
}

export async function authenticateWithBiometrics<TUser = unknown>(
  username?: string,
  portal?: 'STAFF' | 'ADMIN'
) {
  const { options, challengeId } = await apiFetch<{
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeId: number;
  }>('/api/auth/webauthn/login-options', {
    method: 'POST',
    body: JSON.stringify({ username: username || '', portal }),
  });

  let assertion;
  try {
    assertion = await startAuthentication({ optionsJSON: options });
  } catch (err) {
    throw new Error(formatWebAuthnError(err));
  }

  return apiFetch<{ token: string; expiresAt: string; user: TUser }>('/api/auth/webauthn/login-verify', {
    method: 'POST',
    body: JSON.stringify({ response: assertion, challengeId, portal }),
  });
}

export async function performBiometricStepUp(): Promise<string> {
  const { options, challengeId } = await apiFetch<{
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeId: number;
  }>('/api/auth/webauthn/stepup-options', {
    method: 'POST',
    body: JSON.stringify({}),
  });

  let assertion;
  try {
    assertion = await startAuthentication({ optionsJSON: options });
  } catch (err) {
    throw new Error(formatWebAuthnError(err));
  }

  const res = await apiFetch<{ verified: boolean; stepUpToken: string }>('/api/auth/webauthn/stepup-verify', {
    method: 'POST',
    body: JSON.stringify({ response: assertion, challengeId }),
  });

  return res.stepUpToken;
}
