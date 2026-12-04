import { Client } from 'ldapts';
import { getSetting } from './db.ts';

export interface ActiveDirectoryConfig {
  enabled: boolean;
  ldapUrl: string;
  domain: string;
  baseDn: string;
  autoProvision: boolean;
  azureTenantId: string;
  azureClientId: string;
}

export interface AdAuthenticatedProfile {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
  department: string;
  telephone: string;
  title: string;
  dn: string;
}

export function getActiveDirectoryConfig(): ActiveDirectoryConfig {
  const envUrl = process.env.AD_LDAP_URL?.trim() || '';
  const ldapUrl = getSetting('ad_ldap_url', envUrl).trim() || envUrl;
  const enabledSetting = getSetting('ad_enabled', ldapUrl ? 'true' : 'false') === 'true';
  return {
    enabled: enabledSetting || Boolean(envUrl),
    ldapUrl,
    domain: getSetting('ad_domain', process.env.AD_DOMAIN || 'lubagahospital.org').trim(),
    baseDn: getSetting('ad_base_dn', process.env.AD_BASE_DN || 'dc=lubagahospital,dc=org').trim(),
    autoProvision: getSetting('ad_auto_provision', 'true') !== 'false',
    azureTenantId: getSetting('azure_ad_tenant_id', process.env.AZURE_AD_TENANT_ID || '').trim(),
    azureClientId: getSetting('azure_ad_client_id', process.env.AZURE_AD_CLIENT_ID || '').trim(),
  };
}

function escapeLdapFilter(value: string): string {
  return value.replace(/[\0*()\\]/g, (ch) => {
    const hex = ch.charCodeAt(0).toString(16).padStart(2, '0');
    return `\\${hex}`;
  });
}

function parseAdCredentials(rawUsername: string, defaultDomain: string): {
  samAccountName: string;
  upn: string;
} {
  const trimmed = rawUsername.trim();
  if (trimmed.includes('\\')) {
    const parts = trimmed.split('\\');
    const sam = parts[parts.length - 1].trim();
    return { samAccountName: sam, upn: `${sam}@${defaultDomain}` };
  }
  if (trimmed.includes('@')) {
    const sam = trimmed.split('@')[0].trim();
    return { samAccountName: sam, upn: trimmed };
  }
  return { samAccountName: trimmed, upn: `${trimmed}@${defaultDomain}` };
}

export async function authenticateViaActiveDirectory(
  rawUsername: string,
  password: string
): Promise<AdAuthenticatedProfile> {
  const cfg = getActiveDirectoryConfig();
  if (!cfg.enabled) {
    throw new Error('Active Directory integration is not enabled. Please contact the IT Administrator.');
  }
  if (!cfg.ldapUrl) {
    throw new Error(
      'Active Directory LDAP server URL is not configured yet. IT Admin can configure AD_LDAP_URL in Settings -> Active Directory.'
    );
  }
  if (!/^ldaps?:\/\//i.test(cfg.ldapUrl)) {
    throw new Error('Active Directory LDAP URL must use ldap:// or ldaps://.');
  }
  if (!rawUsername.trim() || !password) {
    throw new Error('Domain username/email and password are required.');
  }

  const { samAccountName, upn } = parseAdCredentials(rawUsername, cfg.domain);
  const client = new Client({
    url: cfg.ldapUrl,
    timeout: 8000,
    connectTimeout: 8000,
  });

  try {
    // Bind directly as the authenticating AD user (UPN or DOMAIN\username)
    await client.bind(upn, password);

    let entry: Record<string, unknown> | undefined;
    if (cfg.baseDn) {
      const safeSam = escapeLdapFilter(samAccountName);
      const safeUpn = escapeLdapFilter(upn);
      const { searchEntries } = await client.search(cfg.baseDn, {
        scope: 'sub',
        filter: `(|(sAMAccountName=${safeSam})(userPrincipalName=${safeUpn})(mail=${safeUpn}))`,
        attributes: ['cn', 'givenName', 'sn', 'displayName', 'mail', 'telephoneNumber', 'department', 'title', 'sAMAccountName', 'distinguishedName'],
        sizeLimit: 1,
      });
      entry = searchEntries[0] as Record<string, unknown> | undefined;
    }

    const first = typeof entry?.givenName === 'string' && entry.givenName.trim() ? entry.givenName.trim() : samAccountName;
    const last = typeof entry?.sn === 'string' ? entry.sn.trim() : '';
    const display =
      typeof entry?.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim()
        : typeof entry?.cn === 'string' && entry.cn.trim()
          ? entry.cn.trim()
          : `${first} ${last}`.trim();
    const mail =
      typeof entry?.mail === 'string' && entry.mail.trim() ? entry.mail.trim().toLowerCase() : upn.toLowerCase();
    const phone =
      typeof entry?.telephoneNumber === 'string' && entry.telephoneNumber.trim()
        ? entry.telephoneNumber.trim()
        : '+256 414 000 000';
    const department =
      typeof entry?.department === 'string' && entry.department.trim() ? entry.department.trim() : '';
    const title = typeof entry?.title === 'string' && entry.title.trim() ? entry.title.trim() : 'Hospital Staff (AD)';
    const dn = typeof entry?.distinguishedName === 'string' ? entry.distinguishedName : `cn=${samAccountName},${cfg.baseDn}`;

    return {
      username: samAccountName.toLowerCase(),
      email: mail,
      firstName: first,
      lastName: last,
      fullName: display,
      department,
      telephone: phone,
      title,
      dn,
    };
  } finally {
    try {
      await client.unbind();
    } catch {
      // Ignore unbind errors
    }
  }
}

export async function testActiveDirectoryConnection(): Promise<{ ok: boolean; message: string }> {
  const cfg = getActiveDirectoryConfig();
  if (!cfg.ldapUrl) {
    return { ok: false, message: 'No LDAP server URL configured.' };
  }
  if (!/^ldaps?:\/\//i.test(cfg.ldapUrl)) {
    return { ok: false, message: 'LDAP URL must begin with ldap:// or ldaps://.' };
  }
  const client = new Client({ url: cfg.ldapUrl, timeout: 6000, connectTimeout: 6000 });
  try {
    const bindDn = process.env.AD_BIND_DN?.trim();
    const bindPassword = process.env.AD_BIND_PASSWORD;
    if (bindDn && bindPassword) {
      await client.bind(bindDn, bindPassword);
      return { ok: true, message: `Connected and bound to ${cfg.ldapUrl} successfully.` };
    }
    await client.bind('', '');
    return { ok: true, message: `Connected to LDAP directory at ${cfg.ldapUrl}.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to reach Active Directory server.',
    };
  } finally {
    try {
      await client.unbind();
    } catch {
      // Ignore
    }
  }
}
