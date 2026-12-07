import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import { AuthLoginService } from './auth-login.service';
import { AuthSessionService } from './auth-session.service';
import type { UsersService } from '../../users/users.service';
import type { EmailsService } from '../../emails/emails.service';
import type { AuthSessionStore } from './auth-session-store.service';
import { GoogleSignInSettingsService } from './google-sign-in-settings.service';

const userId = '507f1f77bcf86cd799439011';
const secret = 'passkey-regression-test-secret-at-least-32-bytes';

describe('existing password, Google and session contracts', () => {
  const jwt = new JwtService({ secret, signOptions: { expiresIn: '7d' } });
  const config = new ConfigService({
    NODE_ENV: 'production',
    COOKIE_SAME_SITE: 'none',
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
  });
  const user = {
    _id: userId,
    role: 'student',
    isActive: true,
    name: 'Test',
    studentCode: '2026001',
    email: 'test@example.com',
    googleId: 'verified-google-sub',
    googleEmail: 'test@example.com',
    googleLinkPending: false,
    mustChangePassword: false,
    tokenVersion: 3,
    permissions: ['courses.read'],
  };
  const users = {
    findById: jest.fn(),
    findByIdForAuth: jest.fn(),
    findByStudentCode: jest.fn(),
    findLinkedGoogleAccount: jest.fn(),
    validatePassword: jest.fn(),
    isAccountLocked: jest.fn(),
    resetAttemptsAndUpdateLastLogin: jest.fn(),
  };
  const readGoogleSettings = jest.fn();
  const googleSignIn = new GoogleSignInSettingsService(
    { findById: () => ({ lean: readGoogleSettings }) } as never,
    config,
  );
  let sessions: AuthSessionService;
  let login: AuthLoginService;
  beforeEach(() => {
    jest.clearAllMocks();
    readGoogleSettings.mockResolvedValue(null);
    users.findById.mockResolvedValue(user);
    users.findByIdForAuth.mockResolvedValue(user);
    users.findByStudentCode.mockResolvedValue(user);
    users.findLinkedGoogleAccount.mockResolvedValue(user);
    users.validatePassword.mockResolvedValue(true);
    users.isAccountLocked.mockReturnValue(false);
    users.resetAttemptsAndUpdateLastLogin.mockResolvedValue(undefined);
    sessions = new AuthSessionService(
      users as unknown as UsersService,
      jwt,
      config,
      {
        register: jest.fn().mockResolvedValue(undefined),
      } as unknown as AuthSessionStore,
    );
    login = new AuthLoginService(
      users as unknown as UsersService,
      sessions,
      jwt,
      config,
      {} as EmailsService,
      googleSignIn,
    );
    // Provider transport is mocked; real Google credentials are a staging check.
    jest
      .spyOn(
        login as unknown as {
          verifyGoogleCredential: (
            credential: string,
          ) => Promise<{ googleId: string; email: string }>;
        },
        'verifyGoogleCredential',
      )
      .mockResolvedValue({ googleId: user.googleId, email: user.googleEmail });
  });
  it('keeps student password claims and identity', async () => {
    const result = await login.studentLogin({
      studentCode: user.studentCode,
      password: 'current-password',
    });
    expect(jwt.verify(result.token)).toEqual(
      expect.objectContaining({
        sub: userId,
        role: 'student',
        tokenVersion: 3,
      }),
    );
    expect(result.user._id).toBe(userId);
  });
  it('keeps verified linked Google identity, authorization and token semantics', async () => {
    const result = await login.googleLogin('mock-google-credential');
    expect(result.user._id).toBe(userId);
    expect(result.user.permissions).toEqual(user.permissions);
    expect(jwt.verify(result.token)).toEqual(
      expect.objectContaining({
        sub: userId,
        role: 'student',
        tokenVersion: 3,
      }),
    );
    expect(users.findLinkedGoogleAccount).toHaveBeenCalledWith({
      googleId: user.googleId,
      googleEmail: user.googleEmail,
    });
  });
  it('never creates an account for an unlinked Google identity', async () => {
    users.findLinkedGoogleAccount.mockResolvedValue(null);
    await expect(login.googleLogin('unlinked')).rejects.toThrow();
    expect(users.resetAttemptsAndUpdateLastLogin).not.toHaveBeenCalled();
  });
  it('blocks Google before verification when disabled and keeps student password sign-in available', async () => {
    readGoogleSettings.mockResolvedValue({ studentLoginEnabled: false });
    await expect(googleSignIn.capabilities()).resolves.toEqual({
      enabled: false,
    });
    await expect(
      login.googleLogin('mock-google-credential'),
    ).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'GOOGLE_SIGN_IN_DISABLED' }),
    });
    expect(users.findLinkedGoogleAccount).not.toHaveBeenCalled();
    expect(users.resetAttemptsAndUpdateLastLogin).not.toHaveBeenCalled();
    await expect(
      login.studentLogin({
        studentCode: user.studentCode,
        password: 'current-password',
      }),
    ).resolves.toMatchObject({ user: { _id: userId } });
  });

  it('does not issue a Google session if the setting changes during verification', async () => {
    readGoogleSettings
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ studentLoginEnabled: false });
    await expect(
      login.googleLogin('mock-google-credential'),
    ).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'GOOGLE_SIGN_IN_DISABLED' }),
    });
    expect(users.resetAttemptsAndUpdateLastLogin).not.toHaveBeenCalled();
  });

  it('completes an older email-only link using the verified Google subject', async () => {
    const legacy = {
      ...user,
      googleId: undefined,
      googleLinkedAt: new Date(),
      save: jest.fn(),
    };
    users.findById.mockResolvedValue(legacy);
    users.findLinkedGoogleAccount.mockResolvedValue(null);
    await login.verifyGoogleOAuth(userId, 'mock-google-credential');
    expect(legacy.googleId).toBe(user.googleId);
    expect(legacy.save).toHaveBeenCalledTimes(1);
  });
  it.each([
    { googleId: 'different-subject' },
    { isActive: false },
    { role: 'admin' },
  ])(
    'rejects a verified Google credential against incompatible stored policy %j',
    async (policy) => {
      users.findLinkedGoogleAccount.mockResolvedValue({ ...user, ...policy });
      await expect(
        login.googleLogin('synthetic-google-credential'),
      ).rejects.toThrow();
      expect(users.resetAttemptsAndUpdateLastLogin).not.toHaveBeenCalled();
    },
  );
  it('reuses activity and token issuance for credential login', async () => {
    const result = await sessions.completeCredentialLogin(user as never);
    expect(users.resetAttemptsAndUpdateLastLogin).toHaveBeenCalledWith(userId);
    expect(jwt.verify(result.token).sub).toBe(userId);
    expect(result.user).not.toHaveProperty('passwordHash');
  });
  it('preserves Secure, HttpOnly and SameSite plus CSRF refresh and logout cookie behavior', async () => {
    const cookie = jest.fn();
    const clearCookie = jest.fn();
    const res = { cookie, clearCookie } as unknown as Response;
    const token = sessions.generateToken(userId, 'student', 3);
    const csrf = await sessions.setCookieToken(res, token);
    expect(cookie).toHaveBeenCalledWith(
      'access_token',
      token,
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'none',
      }),
    );
    expect(cookie).toHaveBeenCalledWith(
      'csrf_token',
      csrf,
      expect.objectContaining({ httpOnly: false, secure: true }),
    );
    expect(sessions.refreshCsrfToken(res)).not.toBe(csrf);
    sessions.clearCookieToken(res);
    expect(clearCookie).toHaveBeenCalledWith(
      'access_token',
      expect.objectContaining({ httpOnly: true, secure: true }),
    );
    expect(clearCookie).toHaveBeenCalledWith(
      'csrf_token',
      expect.objectContaining({ httpOnly: false }),
    );
  });

  it('blocks student password and Google sign-in with STUDENT_LOGIN_MAINTENANCE while keeping admin login open', async () => {
    const eta = '2026-11-24T16:00:00.000Z';
    const maintenanceSettingsModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            studentLoginMaintenance: true,
            studentLoginMaintenanceEta: new Date(eta),
            studentLoginMaintenanceMessage: 'صيانة مجدولة',
          }),
        }),
      }),
    };
    const gatedLogin = new AuthLoginService(
      {
        ...users,
        findByEmail: jest.fn().mockResolvedValue({
          ...user,
          role: 'admin',
          email: 'admin@bhi.edu.eg',
        }),
      } as unknown as UsersService,
      sessions,
      jwt,
      config,
      {} as EmailsService,
      googleSignIn,
      undefined,
      undefined,
      maintenanceSettingsModel as never,
    );

    await expect(
      gatedLogin.studentLogin({
        studentCode: user.studentCode,
        password: 'current-password',
      }),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({
        code: 'STUDENT_LOGIN_MAINTENANCE',
        eta,
      }),
    });

    await expect(
      gatedLogin.googleLogin('mock-google-credential'),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({
        code: 'STUDENT_LOGIN_MAINTENANCE',
        eta,
      }),
    });

    const adminRes = await gatedLogin.adminLogin({
      email: 'admin@bhi.edu.eg',
      password: 'admin-password',
    });
    expect(adminRes.user.role).toBe('admin');
  });
});
