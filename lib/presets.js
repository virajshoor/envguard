const PRESET_NAMES = [];
const PRESET_SCHEMAS = Object.create(null);
const PRESET_METADATA = [];

{
  const definitions = {
    nextjs: {
      description: 'Next.js application runtime, database, and auth configuration',
      lines: [
        'NODE_ENV:enum(development,test,production):required:Runtime environment',
        'NEXT_PUBLIC_APP_URL:url:optional:Public application URL',
        'DATABASE_URL:uri:optional:Database connection URL',
        'AUTH_SECRET:string:optional:Auth secret::sensitive',
        '@require-if:NODE_ENV=production:AUTH_SECRET:AUTH_SECRET is required in production'
      ]
    },
    vite: {
      description: 'Vite frontend application configuration',
      lines: [
        'NODE_ENV:enum(development,test,production):required:Runtime environment',
        'VITE_APP_URL:url:optional:Public application URL',
        'VITE_API_URL:url:optional:Public API URL'
      ]
    },
    express: {
      description: 'Express server runtime, database, and session configuration',
      lines: [
        'NODE_ENV:enum(development,test,production):required:Runtime environment',
        'PORT:port:required:HTTP server port:default=3000',
        'DATABASE_URL:uri:optional:Database connection URL',
        'SESSION_SECRET:string:optional:Session secret::sensitive',
        '@require-if:NODE_ENV=production:SESSION_SECRET:SESSION_SECRET is required in production'
      ]
    },
    prisma: {
      description: 'Prisma database connection configuration',
      lines: [
        'DATABASE_URL:uri(postgres,postgresql,mysql,sqlserver,mongodb,mongodb+srv,sqlite,file,prisma,prisma+postgres):required:Prisma database URL',
        'DIRECT_URL:uri(postgres,postgresql,mysql,sqlserver,mongodb,mongodb+srv,sqlite,file,prisma,prisma+postgres):optional:Direct database URL'
      ]
    },
    postgres: {
      description: 'PostgreSQL connection configuration',
      lines: [
        'DATABASE_URL:uri(postgres,postgresql):required:Postgres connection URL',
        'PGSSLMODE:enum(disable,allow,prefer,require,verify-ca,verify-full):optional:Postgres SSL mode'
      ]
    },
    stripe: {
      description: 'Stripe API and webhook configuration',
      lines: [
        'STRIPE_SECRET_KEY:string:required:Stripe secret key::sensitive',
        'STRIPE_WEBHOOK_SECRET:string:optional:Stripe webhook signing secret::sensitive',
        'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:string:optional:Stripe publishable key'
      ]
    },
    clerk: {
      description: 'Clerk authentication configuration',
      lines: [
        'CLERK_SECRET_KEY:string:required:Clerk secret key::sensitive',
        'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:string:required:Clerk publishable key',
        'NEXT_PUBLIC_CLERK_SIGN_IN_URL:string:optional:Clerk sign-in path',
        'NEXT_PUBLIC_CLERK_SIGN_UP_URL:string:optional:Clerk sign-up path'
      ]
    },
    authjs: {
      description: 'Auth.js authentication configuration',
      lines: [
        'AUTH_SECRET:string:required:Auth.js secret::sensitive',
        'AUTH_URL:url:optional:Auth.js canonical URL',
        'AUTH_TRUST_HOST:boolean:optional:Trust host header'
      ]
    },
    sentry: {
      description: 'Sentry monitoring configuration',
      lines: [
        'SENTRY_DSN:url:optional:Sentry DSN',
        'SENTRY_AUTH_TOKEN:string:optional:Sentry auth token::sensitive',
        'SENTRY_ORG:string:optional:Sentry organization slug',
        'SENTRY_PROJECT:string:optional:Sentry project slug'
      ]
    },
    redis: {
      description: 'Redis connection and key prefix configuration',
      lines: [
        'REDIS_URL:uri(redis,rediss):required:Redis connection URL',
        'REDIS_PREFIX:string:optional:Redis key prefix',
        'REDIS_TLS:boolean:optional:Enable Redis TLS'
      ]
    },
    aws: {
      description: 'AWS credentials and service configuration',
      lines: [
        'AWS_REGION:string:required:AWS region',
        'AWS_ACCESS_KEY_ID:string:optional:AWS access key ID::sensitive',
        'AWS_SECRET_ACCESS_KEY:string:optional:AWS secret access key::sensitive',
        'AWS_S3_BUCKET:string:optional:S3 bucket name',
        'AWS_ENDPOINT_URL:url:optional:Custom AWS endpoint URL'
      ]
    },
    supabase: {
      description: 'Supabase project and API key configuration',
      lines: [
        'SUPABASE_URL:url:required:Supabase project URL',
        'SUPABASE_ANON_KEY:string:required:Supabase anonymous key::sensitive',
        'SUPABASE_SERVICE_ROLE_KEY:string:optional:Supabase service role key::sensitive'
      ]
    },
    openai: {
      description: 'OpenAI API configuration',
      lines: [
        'OPENAI_API_KEY:string:required:OpenAI API key::sensitive',
        'OPENAI_BASE_URL:url:optional:OpenAI-compatible API base URL',
        'OPENAI_ORG_ID:string:optional:OpenAI organization ID'
      ]
    }
  };

  // Keep module-private arrays unfrozen because V8 slices frozen arrays ~15-35x slower;
  // public functions always return fresh shallow copies.
  const names = Object.keys(definitions);
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    const definition = definitions[name];
    PRESET_NAMES.push(name);
    PRESET_SCHEMAS[name] = [
      '# .env.schema',
      `# Generated by envguard init --preset ${name}`,
      '# Review every key before using this in production.',
      '',
      ...definition.lines,
      ''
    ].join('\n');

    const keys = [];
    for (let lineIndex = 0; lineIndex < definition.lines.length; lineIndex += 1) {
      const line = definition.lines[lineIndex];
      if (line.charCodeAt(0) !== 64) {
        const colon = line.indexOf(':');
        keys.push(colon === -1 ? line : line.slice(0, colon));
      }
    }
    PRESET_METADATA.push({ name, description: definition.description, keys });
  }
}
Object.freeze(PRESET_SCHEMAS);

function normalizePresetName(name) {
  if (typeof name !== 'string' && typeof name !== 'number') {
    return '';
  }
  return String(name).trim().toLowerCase();
}

function presetNames() {
  return PRESET_NAMES.slice();
}

function schemaFromPreset(name) {
  const normalized = normalizePresetName(name);
  if (!normalized || !Object.prototype.hasOwnProperty.call(PRESET_SCHEMAS, normalized)) {
    return null;
  }

  return PRESET_SCHEMAS[normalized];
}

function describePresets() {
  const result = new Array(PRESET_METADATA.length);
  for (let index = 0; index < PRESET_METADATA.length; index += 1) {
    const item = PRESET_METADATA[index];
    result[index] = {
      name: item.name,
      description: item.description,
      keys: item.keys.slice()
    };
  }
  return result;
}

module.exports = {
  presetNames,
  describePresets,
  presetMetadata: describePresets,
  schemaFromPreset
};
