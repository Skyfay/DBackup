import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateEnvironment } from '@/lib/server/env-validation';

const warn = vi.hoisted(() => vi.fn());

vi.mock('@/lib/logging/logger', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn,
            error: vi.fn(),
            debug: vi.fn(),
        }),
    },
}));

const VALID_SECRET = 'a-valid-secret-with-sufficient-length';
const VALID_KEY = 'a'.repeat(64);

const MANAGED_ENV_VARS = [
    'BETTER_AUTH_SECRET', 'ENCRYPTION_KEY', 'BETTER_AUTH_URL',
    'PORT', 'LOG_LEVEL', 'TZ', 'DATABASE_URL', 'TMPDIR',
    'DISABLE_HTTPS', 'CERTS_DIR', 'DATA_DIR', 'TRUSTED_ORIGINS',
    'SQLITE_WAL_MODE', 'DISABLE_EMAIL_LOGIN', 'OIDC_AUTO_REDIRECT',
];

describe('validateEnvironment', () => {
    const saved: Record<string, string | undefined> = {};

    beforeEach(() => {
        MANAGED_ENV_VARS.forEach(k => {
            saved[k] = process.env[k];
            delete process.env[k];
        });
        warn.mockClear();
    });

    afterEach(() => {
        MANAGED_ENV_VARS.forEach(k => {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        });
    });

    it('returns parsed env with defaults when required vars are set', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        process.env.ENCRYPTION_KEY = VALID_KEY;

        const env = validateEnvironment();

        expect(env.BETTER_AUTH_SECRET).toBe(VALID_SECRET);
        expect(env.ENCRYPTION_KEY).toBe(VALID_KEY);
        expect(env.PORT).toBe('3000');
        expect(env.LOG_LEVEL).toBe('info');
        expect(env.TZ).toBe('UTC');
        expect(env.DATABASE_URL).toBe('file:./prisma/dev.db');
        expect(env.DISABLE_HTTPS).toBe('false');
        expect(env.SQLITE_WAL_MODE).toBe('true');
        expect(env.DISABLE_EMAIL_LOGIN).toBe('false');
        expect(env.OIDC_AUTO_REDIRECT).toBeUndefined();
    });

    it('respects overridden optional values', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        process.env.ENCRYPTION_KEY = VALID_KEY;
        process.env.PORT = '8080';
        process.env.LOG_LEVEL = 'debug';
        process.env.TZ = 'Europe/Berlin';

        const env = validateEnvironment();

        expect(env.PORT).toBe('8080');
        expect(env.LOG_LEVEL).toBe('debug');
        expect(env.TZ).toBe('Europe/Berlin');
    });

    it('throws when BETTER_AUTH_SECRET is missing', () => {
        process.env.ENCRYPTION_KEY = VALID_KEY;
        expect(() => validateEnvironment()).toThrow('Startup aborted');
    });

    it('throws when ENCRYPTION_KEY is missing', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        expect(() => validateEnvironment()).toThrow('Startup aborted');
    });

    it('throws when BETTER_AUTH_SECRET is shorter than 16 characters', () => {
        process.env.BETTER_AUTH_SECRET = 'tooshort';
        process.env.ENCRYPTION_KEY = VALID_KEY;
        expect(() => validateEnvironment()).toThrow('Startup aborted');
    });

    it('throws when ENCRYPTION_KEY is not exactly 64 characters', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        process.env.ENCRYPTION_KEY = 'a'.repeat(32);
        expect(() => validateEnvironment()).toThrow('Startup aborted');
    });

    it('refuses a key of 64 characters that are not all hex, which would fail at the first secret', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        for (const key of ['g'.repeat(64), `${'a'.repeat(63)}z`, `${'a'.repeat(62)} b`, 'Z'.repeat(32) + 'f'.repeat(32), `${'a'.repeat(60)}-0ab`]) {
            process.env.ENCRYPTION_KEY = key;
            expect(() => validateEnvironment(), key).toThrow('ENCRYPTION_KEY must hold hex characters only');
        }
    });

    it('takes a key of 64 hex characters in either case, like the output of openssl rand -hex 32', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        process.env.ENCRYPTION_KEY = '0123456789abcdefABCDEF'.repeat(3).slice(0, 64);

        expect(validateEnvironment().ENCRYPTION_KEY).toHaveLength(64);
    });

    it('accepts a disabled email login and an SSO provider ID', () => {
        process.env.BETTER_AUTH_SECRET = VALID_SECRET;
        process.env.ENCRYPTION_KEY = VALID_KEY;
        process.env.DISABLE_EMAIL_LOGIN = 'true';
        process.env.OIDC_AUTO_REDIRECT = 'authentik-742';

        const env = validateEnvironment();

        expect(env.DISABLE_EMAIL_LOGIN).toBe('true');
        expect(env.OIDC_AUTO_REDIRECT).toBe('authentik-742');
    });

    describe('an optional variable DBackup cannot use', () => {
        const warnings = (key: string) => warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes(`${key} is ignored`));

        beforeEach(() => {
            process.env.BETTER_AUTH_SECRET = VALID_SECRET;
            process.env.ENCRYPTION_KEY = VALID_KEY;
        });

        it.each([
            ['LOG_LEVEL', 'verbose', 'info'],
            ['PORT', 'abc', '3000'],
            ['PORT', '70000', '3000'],
            ['DISABLE_HTTPS', '1', 'false'],
            ['DISABLE_EMAIL_LOGIN', 'yes', 'false'],
            ['SQLITE_WAL_MODE', 'off', 'true'],
            ['OIDC_AUTO_REDIRECT', 'Authentik Main', undefined],
            ['BETTER_AUTH_URL', 'backup.example.com', undefined],
            ['BETTER_AUTH_URL', 'backup.example.com:3000', undefined],
        ] as const)('starts with the default and a warning for %s=%s', (key, value, fallback) => {
            process.env[key] = value;
            expect(validateEnvironment()[key]).toBe(fallback);
            // The rest of the app reads process.env itself.
            expect(process.env[key]).toBeUndefined();
            expect(warnings(key)).toHaveLength(1);
        });

        it.each(['LOG_LEVEL', 'PORT', 'DISABLE_HTTPS', 'OIDC_AUTO_REDIRECT', 'BETTER_AUTH_URL'])('takes an empty %s as not set, without calling it wrong', (key) => {
            process.env[key] = '';
            validateEnvironment();
            expect(process.env[key]).toBeUndefined();
            expect(warnings(key)).toEqual([]);
        });
    });

    describe('BETTER_AUTH_URL', () => {
        const warnings = () => warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('BETTER_AUTH_URL'));

        beforeEach(() => {
            process.env.BETTER_AUTH_SECRET = VALID_SECRET;
            process.env.ENCRYPTION_KEY = VALID_KEY;
        });

        it('warns when it is not set, since the redirects then go to localhost', () => {
            validateEnvironment();
            expect(warnings()).toEqual([expect.stringContaining('BETTER_AUTH_URL is not set')]);
        });

        it('warns about plain HTTP on another host, and says the cookie lacks Secure behind a proxy without HTTPS', () => {
            process.env.BETTER_AUTH_URL = 'http://backup.example.com';
            process.env.DISABLE_HTTPS = 'true';
            validateEnvironment();
            expect(warnings()).toEqual([expect.stringMatching(/http:\/\/backup\.example\.com.*without Secure/)]);
        });

        it('warns once about an address without http:// or https://, not also that none is set', () => {
            process.env.BETTER_AUTH_URL = 'backup.example.com';
            validateEnvironment();
            expect(warnings()).toEqual([expect.stringContaining('BETTER_AUTH_URL is ignored')]);
        });

        it('leaves out a path, under which no sign-in would answer, and says so', () => {
            process.env.BETTER_AUTH_URL = 'https://backup.example.com:8443/dbackup/';
            expect(validateEnvironment().BETTER_AUTH_URL).toBe('https://backup.example.com:8443');
            expect(process.env.BETTER_AUTH_URL).toBe('https://backup.example.com:8443');
            expect(warnings()).toEqual([expect.stringContaining('names a path')]);
        });

        it('keeps an address with a slash at its end as it is', () => {
            process.env.BETTER_AUTH_URL = 'https://backup.example.com/';
            expect(validateEnvironment().BETTER_AUTH_URL).toBe('https://backup.example.com/');
            expect(warnings()).toEqual([]);
        });

        it('says nothing for an https address or plain HTTP on localhost', () => {
            for (const url of ['https://backup.example.com', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
                process.env.BETTER_AUTH_URL = url;
                validateEnvironment();
            }
            expect(warnings()).toEqual([]);
        });
    });
});
