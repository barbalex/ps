import type { UsersUserId } from './Users.ts';

/** Identifier type for public.auth_desktop_devices */
export type AuthDesktopDevicesDeviceId = string & { __brand: 'public.auth_desktop_devices' };

/**
 * Represents the table public.auth_desktop_devices
 * The desktop companions signed in to an account, with the hash of each one's device credential. A changed or reset password revokes the account's companions (revoke_desktop_devices_on_password_change)
 */
export default interface AuthDesktopDevices {
  device_id: AuthDesktopDevicesDeviceId;

  user_id: UsersUserId;

  name: string;

  credential_hash: string | null;

  previous_hash: string | null;

  rotated_at: Date | null;

  code_hash: string | null;

  code_challenge: string | null;

  redirect_uri: string | null;

  code_expires_at: Date | null;

  last_used_at: Date | null;

  revoked_at: Date | null;

  sys_period: string | null;

  created_at: Date;

  updated_at: Date;
}

/**
 * Represents the initializer for the table public.auth_desktop_devices
 * The desktop companions signed in to an account, with the hash of each one's device credential. A changed or reset password revokes the account's companions (revoke_desktop_devices_on_password_change)
 */
export interface AuthDesktopDevicesInitializer {
  /** Default value: uuidv7() */
  device_id?: AuthDesktopDevicesDeviceId;

  user_id: UsersUserId;

  name: string;

  credential_hash?: string | null;

  previous_hash?: string | null;

  rotated_at?: Date | null;

  code_hash?: string | null;

  code_challenge?: string | null;

  redirect_uri?: string | null;

  code_expires_at?: Date | null;

  last_used_at?: Date | null;

  revoked_at?: Date | null;

  sys_period?: string | null;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;
}

/**
 * Represents the mutator for the table public.auth_desktop_devices
 * The desktop companions signed in to an account, with the hash of each one's device credential. A changed or reset password revokes the account's companions (revoke_desktop_devices_on_password_change)
 */
export interface AuthDesktopDevicesMutator {
  device_id?: AuthDesktopDevicesDeviceId;

  user_id?: UsersUserId;

  name?: string;

  credential_hash?: string | null;

  previous_hash?: string | null;

  rotated_at?: Date | null;

  code_hash?: string | null;

  code_challenge?: string | null;

  redirect_uri?: string | null;

  code_expires_at?: Date | null;

  last_used_at?: Date | null;

  revoked_at?: Date | null;

  sys_period?: string | null;

  created_at?: Date;

  updated_at?: Date;
}