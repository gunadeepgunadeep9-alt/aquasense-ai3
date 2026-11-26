import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";

const DEFAULT_TABLE_NAME = "water_quality_records";
const VALID_TABLE_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export interface SupabaseConfigState {
  url: string | null;
  key: string | null;
  keyType: "service_role" | "anon" | "none";
  tableName: string;
  missingVars: string[];
  configError: string | null;
}

export interface NormalizedWaterRecordPayload {
  device_id: string;
  location: string;
  ph: number;
  turbidity: number;
  temperature: number;
  tds: number;
  wqi: number;
  status: "Normal" | "Warning" | "Critical";
  notes: string | null;
  recorded_at: string;
}

function readEnv(name: string): string | null {
  const raw = process.env[name]?.trim();
  if (!raw || raw.startsWith("MY_") || raw.includes("YOUR_PROJECT_REF") || raw.includes("YOUR_SUPABASE_")) {
    return null;
  }
  return raw;
}

export function getSupabaseConfig(): SupabaseConfigState {
  const url = readEnv("SUPABASE_URL") ?? readEnv("VITE_SUPABASE_URL");
  const serviceKey = readEnv("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = readEnv("SUPABASE_ANON_KEY") ?? readEnv("VITE_SUPABASE_ANON_KEY");

  const key = serviceKey ?? anonKey;
  const keyType: SupabaseConfigState["keyType"] = serviceKey
    ? "service_role"
    : anonKey
      ? "anon"
      : "none";

  const requestedTable = readEnv("SUPABASE_TABLE_NAME") ?? DEFAULT_TABLE_NAME;
  const tableName = VALID_TABLE_REGEX.test(requestedTable) ? requestedTable : DEFAULT_TABLE_NAME;

  const missingVars: string[] = [];
  if (!url) missingVars.push("SUPABASE_URL");
  if (!key) missingVars.push("SUPABASE_ANON_KEY");

  let configError: string | null = null;
  if (missingVars.length > 0) {
    configError = `Missing Supabase environment variable(s): ${missingVars.join(", ")}. Add them in Settings > Secrets (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are also supported).`;
  } else if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        configError = "SUPABASE_URL must start with https://";
      }
    } catch {
      configError = "SUPABASE_URL is not a valid URL. Expected format: https://<project-ref>.supabase.co";
    }
  }

  return {
    url,
    key,
    keyType,
    tableName,
    missingVars,
    configError,
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedSignature = "";

export function getSupabaseClient(): {
  client: SupabaseClient | null;
  config: SupabaseConfigState;
} {
  const config = getSupabaseConfig();
  if (config.configError || !config.url || !config.key) {
    return { client: null, config };
  }

  const signature = `${config.url}::${config.key.slice(0, 12)}::${config.keyType}`;
  if (!cachedClient || cachedSignature !== signature) {
    cachedClient = createClient(config.url, config.key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedSignature = signature;
  }

  return { client: cachedClient, config };
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function computeServerWqi(
  ph: number,
  turbidity: number,
  temperature: number,
  tds: number
): number {
  const phDev = Math.abs(ph - 7.2);
  const qPh = clamp(100 - phDev * 32, 10, 100);
  const qTurb = clamp(100 - turbidity * 11.5, 5, 100);
  const tempDev =
    temperature > 25 ? temperature - 25 : temperature < 18 ? 18 - temperature : 0;
  const qTemp = clamp(100 - tempDev * 4.5, 20, 100);
  const qTds = clamp(100 - Math.max(0, tds - 120) * 0.14, 10, 100);
  return Math.round(clamp(qPh * 0.3 + qTurb * 0.3 + qTds * 0.25 + qTemp * 0.15, 0, 100));
}

export function deriveRecordStatus(
  ph: number,
  turbidity: number,
  temperature: number,
  tds: number
): "Normal" | "Warning" | "Critical" {
  if (ph < 6.5 || ph > 8.5 || turbidity > 5.0 || temperature < 10 || temperature > 30 || tds > 500) {
    return "Critical";
  }
  if (ph < 6.8 || ph > 8.2 || turbidity > 3.9 || temperature < 12 || temperature > 27.5 || tds > 410) {
    return "Warning";
  }
  return "Normal";
}

export function validateWaterRecordInput(body: unknown): {
  data?: NormalizedWaterRecordPayload;
  errors?: Record<string, string>;
} {
  if (!body || typeof body !== "object") {
    return { errors: { form: "Request body must be a JSON object." } };
  }

  const input = body as Record<string, unknown>;
  const errors: Record<string, string> = {};

  const deviceId = typeof input.device_id === "string" ? input.device_id.trim() : "";
  const location = typeof input.location === "string" ? input.location.trim() : "";
  const ph = Number(input.ph);
  const turbidity = Number(input.turbidity);
  const temperature = Number(input.temperature);
  const tds = Number(input.tds);
  const notesRaw = typeof input.notes === "string" ? input.notes.trim() : "";

  if (!deviceId || deviceId.length > 64) {
    errors.device_id = "Device ID is required (max 64 characters).";
  }
  if (!location || location.length > 120) {
    errors.location = "Monitoring location is required (max 120 characters).";
  }
  if (!Number.isFinite(ph) || ph < 0 || ph > 14) {
    errors.ph = "pH must be a number between 0 and 14.";
  }
  if (!Number.isFinite(turbidity) || turbidity < 0 || turbidity > 1000) {
    errors.turbidity = "Turbidity must be a number between 0 and 1000 NTU.";
  }
  if (!Number.isFinite(temperature) || temperature < -20 || temperature > 100) {
    errors.temperature = "Temperature must be between -20 °C and 100 °C.";
  }
  if (!Number.isFinite(tds) || tds < 0 || tds > 10000) {
    errors.tds = "TDS must be a number between 0 and 10,000 ppm.";
  }
  if (notesRaw.length > 500) {
    errors.notes = "Notes must be 500 characters or fewer.";
  }

  let recordedAt = new Date().toISOString();
  if (typeof input.recorded_at === "string" && input.recorded_at.trim()) {
    const parsedDate = new Date(input.recorded_at);
    if (Number.isNaN(parsedDate.getTime())) {
      errors.recorded_at = "Recorded timestamp must be a valid ISO date.";
    } else {
      recordedAt = parsedDate.toISOString();
    }
  }

  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  const roundedPh = Number(ph.toFixed(2));
  const roundedTurb = Number(turbidity.toFixed(2));
  const roundedTemp = Number(temperature.toFixed(1));
  const roundedTds = Math.round(tds);

  return {
    data: {
      device_id: deviceId,
      location,
      ph: roundedPh,
      turbidity: roundedTurb,
      temperature: roundedTemp,
      tds: roundedTds,
      wqi: computeServerWqi(roundedPh, roundedTurb, roundedTemp, roundedTds),
      status: deriveRecordStatus(roundedPh, roundedTurb, roundedTemp, roundedTds),
      notes: notesRaw || null,
      recorded_at: recordedAt,
    },
  };
}

export function mapSupabaseError(
  error: PostgrestError,
  tableName: string
): { status: number; code: string; message: string; hint?: string } {
  const code = error.code || "SUPABASE_ERROR";

  if (code === "42P01" || code === "PGRST205") {
    return {
      status: 404,
      code,
      message: `Table "${tableName}" was not found in your Supabase database.`,
      hint: "Run supabase/schema.sql in your Supabase SQL Editor, or set SUPABASE_TABLE_NAME to match your existing table.",
    };
  }

  if (code === "42501") {
    return {
      status: 403,
      code,
      message: `Row Level Security (RLS) policy blocked this operation on "${tableName}".`,
      hint: "Add SELECT/INSERT/UPDATE/DELETE policies in Supabase (see supabase/schema.sql) or configure SUPABASE_SERVICE_ROLE_KEY on the server.",
    };
  }

  if (code === "42703" || code === "PGRST204") {
    return {
      status: 400,
      code,
      message: `Column mismatch on table "${tableName}": ${error.message}`,
      hint: "Verify your Supabase table columns match: id, device_id, location, ph, turbidity, temperature, tds, wqi, status, notes, recorded_at.",
    };
  }

  if (code === "22P02") {
    return {
      status: 400,
      code,
      message: `Invalid record ID or field type: ${error.message}`,
    };
  }

  if (code === "23514") {
    return {
      status: 400,
      code,
      message: `Database constraint check failed: ${error.message}`,
    };
  }

  if (code === "PGRST116") {
    return {
      status: 404,
      code,
      message: "Record not found (or blocked by RLS policy).",
    };
  }

  return {
    status: 502,
    code,
    message: error.message || "Supabase request failed.",
    hint: error.hint || undefined,
  };
}
