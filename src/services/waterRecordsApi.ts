import {
  SupabaseHealthStatus,
  WaterQualityRecord,
  WaterQualityRecordInput,
} from "../types/water";

export class ApiError extends Error {
  status: number;
  code?: string;
  hint?: string;
  fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    status: number,
    options?: {
      code?: string;
      hint?: string;
      fieldErrors?: Record<string, string>;
    }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.hint = options?.hint;
    this.fieldErrors = options?.fieldErrors;
  }
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: text };
  }
}

function buildError(res: Response, body: Record<string, unknown>, fallback: string): ApiError {
  const message = typeof body.error === "string" ? body.error : fallback;
  return new ApiError(message, res.status, {
    code: typeof body.code === "string" ? body.code : undefined,
    hint: typeof body.hint === "string" ? body.hint : undefined,
    fieldErrors:
      body.fieldErrors && typeof body.fieldErrors === "object"
        ? (body.fieldErrors as Record<string, string>)
        : undefined,
  });
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthStatus> {
  const res = await fetch("/api/supabase/health", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const data = await parseJsonSafe(res);
  return {
    connected: Boolean(data.connected),
    configured: Boolean(data.configured),
    tableName: typeof data.tableName === "string" ? data.tableName : "water_quality_records",
    keyType:
      data.keyType === "service_role" || data.keyType === "anon" ? data.keyType : "none",
    recordCount: typeof data.recordCount === "number" ? data.recordCount : null,
    error: typeof data.error === "string" ? data.error : undefined,
    hint: typeof data.hint === "string" ? data.hint : undefined,
    code: typeof data.code === "string" ? data.code : undefined,
    missingVars: Array.isArray(data.missingVars)
      ? data.missingVars.filter((v): v is string => typeof v === "string")
      : undefined,
  };
}

export async function fetchWaterRecords(params?: {
  deviceId?: string;
  status?: string;
  limit?: number;
}): Promise<{ records: WaterQualityRecord[]; tableName: string }> {
  const search = new URLSearchParams();
  if (params?.deviceId) search.set("deviceId", params.deviceId);
  if (params?.status && params.status !== "All") search.set("status", params.status);
  if (params?.limit) search.set("limit", String(params.limit));

  const qs = search.toString();
  const res = await fetch(`/api/records${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const body = await parseJsonSafe(res);

  if (!res.ok) {
    throw buildError(res, body, `Failed to load water quality records (${res.status}).`);
  }

  return {
    records: Array.isArray(body.records) ? (body.records as WaterQualityRecord[]) : [],
    tableName: typeof body.tableName === "string" ? body.tableName : "water_quality_records",
  };
}

export async function createWaterRecord(
  payload: WaterQualityRecordInput
): Promise<WaterQualityRecord> {
  const res = await fetch("/api/records", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await parseJsonSafe(res);

  if (!res.ok) {
    throw buildError(res, body, `Failed to create record (${res.status}).`);
  }

  return body.record as WaterQualityRecord;
}

export async function updateWaterRecord(
  id: string,
  payload: WaterQualityRecordInput
): Promise<WaterQualityRecord> {
  const res = await fetch(`/api/records/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await parseJsonSafe(res);

  if (!res.ok) {
    throw buildError(res, body, `Failed to update record (${res.status}).`);
  }

  return body.record as WaterQualityRecord;
}

export async function deleteWaterRecord(id: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/records/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  const body = await parseJsonSafe(res);

  if (!res.ok) {
    throw buildError(res, body, `Failed to delete record (${res.status}).`);
  }

  return {
    deleted: Boolean(body.deleted),
    id: typeof body.id === "string" ? body.id : id,
  };
}
