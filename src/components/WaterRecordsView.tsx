import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Database,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  IoTDeviceNode,
  SensorReading,
  SupabaseHealthStatus,
  ThresholdConfig,
  WaterQualityRecord,
} from "../types/water";
import {
  ApiError,
  checkSupabaseHealth,
  createWaterRecord,
  deleteWaterRecord,
  fetchWaterRecords,
  updateWaterRecord,
} from "../services/waterRecordsApi";
import { calculateWQI, getWQILabel } from "../utils/waterQuality";

interface WaterRecordsViewProps {
  activeNode: IoTDeviceNode;
  nodes: IoTDeviceNode[];
  latest: SensorReading;
  thresholds: ThresholdConfig;
}

interface RecordFormState {
  device_id: string;
  location: string;
  ph: string;
  turbidity: string;
  temperature: string;
  tds: string;
  notes: string;
}

const EMPTY_FORM = (node: IoTDeviceNode): RecordFormState => ({
  device_id: node.id,
  location: node.location,
  ph: "",
  turbidity: "",
  temperature: "",
  tds: "",
  notes: "",
});

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function validateForm(form: RecordFormState): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.device_id.trim()) {
    errors.device_id = "Device ID is required.";
  }
  if (!form.location.trim()) {
    errors.location = "Location is required.";
  }

  const ph = Number(form.ph);
  if (form.ph.trim() === "" || !Number.isFinite(ph) || ph < 0 || ph > 14) {
    errors.ph = "Enter a valid pH between 0 and 14.";
  }

  const turbidity = Number(form.turbidity);
  if (
    form.turbidity.trim() === "" ||
    !Number.isFinite(turbidity) ||
    turbidity < 0 ||
    turbidity > 1000
  ) {
    errors.turbidity = "Enter turbidity between 0 and 1000 NTU.";
  }

  const temperature = Number(form.temperature);
  if (
    form.temperature.trim() === "" ||
    !Number.isFinite(temperature) ||
    temperature < -20 ||
    temperature > 100
  ) {
    errors.temperature = "Enter temperature between -20 and 100 °C.";
  }

  const tds = Number(form.tds);
  if (form.tds.trim() === "" || !Number.isFinite(tds) || tds < 0 || tds > 10000) {
    errors.tds = "Enter TDS between 0 and 10,000 ppm.";
  }

  if (form.notes.length > 500) {
    errors.notes = "Notes must be 500 characters or fewer.";
  }

  return errors;
}

export const WaterRecordsView: React.FC<WaterRecordsViewProps> = ({
  activeNode,
  nodes,
  latest,
  thresholds,
}) => {
  const [health, setHealth] = useState<SupabaseHealthStatus | null>(null);
  const [records, setRecords] = useState<WaterQualityRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"All" | "Normal" | "Warning" | "Critical">(
    "All"
  );

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingRecord, setEditingRecord] = useState<WaterQualityRecord | null>(null);
  const [formState, setFormState] = useState<RecordFormState>(() => EMPTY_FORM(activeNode));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    hint?: string;
    code?: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);

    try {
      const healthRes = await checkSupabaseHealth();
      setHealth(healthRes);

      if (!healthRes.connected) {
        setRecords([]);
        setErrorBanner({
          message: healthRes.error ?? "Unable to connect to Supabase.",
          hint: healthRes.hint,
          code: healthRes.code,
        });
        return;
      }

      const data = await fetchWaterRecords({ limit: 200 });
      setRecords(data.records);
    } catch (err: unknown) {
      setRecords([]);
      if (err instanceof ApiError) {
        setErrorBanner({
          message: err.message,
          hint: err.hint,
          code: err.code,
        });
      } else {
        setErrorBanner({
          message: err instanceof Error ? err.message : "Failed to load Supabase records.",
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setErrorBanner(null);
  };

  const openCreateEmpty = () => {
    setEditingRecord(null);
    setFormState(EMPTY_FORM(activeNode));
    setFieldErrors({});
    setFormOpen(true);
  };

  const openCaptureLive = () => {
    setEditingRecord(null);
    setFormState({
      device_id: activeNode.id,
      location: activeNode.location,
      ph: latest.ph.toFixed(2),
      turbidity: latest.turbidity.toFixed(2),
      temperature: latest.temperature.toFixed(1),
      tds: String(Math.round(latest.tds)),
      notes: `Captured from live ESP32 stream (${activeNode.name})`,
    });
    setFieldErrors({});
    setFormOpen(true);
  };

  const openEditRecord = (record: WaterQualityRecord) => {
    setEditingRecord(record);
    setFormState({
      device_id: record.device_id,
      location: record.location,
      ph: String(record.ph),
      turbidity: String(record.turbidity),
      temperature: String(record.temperature),
      tds: String(record.tds),
      notes: record.notes ?? "",
    });
    setFieldErrors({});
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingRecord(null);
    setFieldErrors({});
  };

  const handleFieldChange = (field: keyof RecordFormState, value: string) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg(null);
    setErrorBanner(null);

    const clientErrors = validateForm(formState);
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    const payload = {
      device_id: formState.device_id.trim(),
      location: formState.location.trim(),
      ph: Number(formState.ph),
      turbidity: Number(formState.turbidity),
      temperature: Number(formState.temperature),
      tds: Math.round(Number(formState.tds)),
      notes: formState.notes.trim() || null,
      recorded_at: editingRecord ? editingRecord.recorded_at : new Date().toISOString(),
    };

    setSaving(true);
    try {
      if (editingRecord) {
        await updateWaterRecord(editingRecord.id, payload);
        closeForm();
        await loadData();
        showSuccess(`Record updated in Supabase (${payload.device_id} · ${payload.location}).`);
      } else {
        await createWaterRecord(payload);
        closeForm();
        await loadData();
        showSuccess(`New water quality record saved to Supabase (${payload.device_id}).`);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.fieldErrors) {
          setFieldErrors(err.fieldErrors);
        }
        setErrorBanner({
          message: err.message,
          hint: err.hint,
          code: err.code,
        });
      } else {
        setErrorBanner({
          message: err instanceof Error ? err.message : "Database write failed.",
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (record: WaterQualityRecord) => {
    setDeletingId(record.id);
    setSuccessMsg(null);
    setErrorBanner(null);

    try {
      await deleteWaterRecord(record.id);
      setConfirmDeleteId(null);
      await loadData();
      showSuccess(`Record deleted from Supabase (${record.device_id}).`);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorBanner({
          message: err.message,
          hint: err.hint,
          code: err.code,
        });
      } else {
        setErrorBanner({
          message: err instanceof Error ? err.message : "Failed to delete record.",
        });
      }
    } finally {
      setDeletingId(null);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.device_id.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        (r.notes ?? "").toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });
  }, [records, searchQuery, statusFilter]);

  const previewWqi = useMemo(() => {
    const ph = Number(formState.ph);
    const turb = Number(formState.turbidity);
    const temp = Number(formState.temperature);
    const tds = Number(formState.tds);
    if (
      formState.ph === "" ||
      formState.turbidity === "" ||
      formState.temperature === "" ||
      formState.tds === "" ||
      !Number.isFinite(ph) ||
      !Number.isFinite(turb) ||
      !Number.isFinite(temp) ||
      !Number.isFinite(tds)
    ) {
      return null;
    }
    const wqi = calculateWQI(ph, turb, temp, tds);
    return { wqi, info: getWQILabel(wqi) };
  }, [formState.ph, formState.turbidity, formState.temperature, formState.tds]);

  const statusBadgeClass = (status: WaterQualityRecord["status"]) => {
    if (status === "Critical") {
      return "border-red-200 bg-red-50 text-red-700";
    }
    if (status === "Warning") {
      return "border-amber-200 bg-amber-50 text-amber-700";
    }
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  };

  return (
    <div className="space-y-6">
      {/* Header & Action Controls */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm lg:flex-row lg:items-center">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Water Quality Records
            </h1>
            {health && (
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  health.connected
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                {health.connected
                  ? `Supabase · ${health.tableName}`
                  : "Supabase Disconnected"}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Create, inspect, update, and delete persisted water-quality measurements stored in
            Supabase
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={openCaptureLive}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 whitespace-nowrap shrink-0"
          >
            <Cpu className="h-3.5 w-3.5" />
            Capture Live ESP32
          </button>

          <button
            type="button"
            onClick={openCreateEmpty}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Record
          </button>
        </div>
      </div>

      {/* Success Feedback Banner */}
      {successMsg && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800"
        >
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="Dismiss success message"
            className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Error / Supabase Diagnostic Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-xs text-red-900"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {errorBanner.code ? `[${errorBanner.code}] ` : ""}
                  {errorBanner.message}
                </div>
                {errorBanner.hint && (
                  <p className="text-red-700">{errorBanner.hint}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error message"
              className="rounded p-0.5 text-red-700 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit Form Card */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-2xl border border-sky-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {editingRecord ? "Edit Water Quality Record" : "Create Water Quality Record"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {editingRecord
                  ? `Updating record ID ${editingRecord.id}`
                  : "Enter laboratory or ESP32 sensor measurements to insert directly into Supabase"}
              </p>
            </div>
            <button
              type="button"
              onClick={closeForm}
              aria-label="Close form"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Device ID */}
            <div>
              <label
                htmlFor="record-device-id"
                className="block text-xs font-semibold text-slate-700"
              >
                ESP32 Node / Device ID
              </label>
              <input
                id="record-device-id"
                type="text"
                list="aquasense-node-ids"
                value={formState.device_id}
                onChange={(e) => handleFieldChange("device_id", e.target.value)}
                placeholder="AS-NODE-01"
                className={`mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.device_id ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              <datalist id="aquasense-node-ids">
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </datalist>
              {fieldErrors.device_id && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.device_id}</p>
              )}
            </div>

            {/* Location */}
            <div className="sm:col-span-2">
              <label
                htmlFor="record-location"
                className="block text-xs font-semibold text-slate-700"
              >
                Monitoring Location
              </label>
              <input
                id="record-location"
                type="text"
                value={formState.location}
                onChange={(e) => handleFieldChange("location", e.target.value)}
                placeholder="North Intake Canal · Sector A"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.location ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.location && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.location}</p>
              )}
            </div>

            {/* pH */}
            <div>
              <label htmlFor="record-ph" className="block text-xs font-semibold text-slate-700">
                pH Level (Safe {thresholds.phMin}–{thresholds.phMax})
              </label>
              <input
                id="record-ph"
                type="number"
                step="0.01"
                min="0"
                max="14"
                value={formState.ph}
                onChange={(e) => handleFieldChange("ph", e.target.value)}
                placeholder="7.20"
                className={`mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.ph ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.ph && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.ph}</p>
              )}
            </div>

            {/* Turbidity */}
            <div>
              <label
                htmlFor="record-turbidity"
                className="block text-xs font-semibold text-slate-700"
              >
                Turbidity (NTU · Max {thresholds.turbidityMax})
              </label>
              <input
                id="record-turbidity"
                type="number"
                step="0.01"
                min="0"
                max="1000"
                value={formState.turbidity}
                onChange={(e) => handleFieldChange("turbidity", e.target.value)}
                placeholder="2.35"
                className={`mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.turbidity ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.turbidity && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.turbidity}</p>
              )}
            </div>

            {/* Temperature */}
            <div>
              <label htmlFor="record-temp" className="block text-xs font-semibold text-slate-700">
                Temperature (°C · {thresholds.tempMin}–{thresholds.tempMax})
              </label>
              <input
                id="record-temp"
                type="number"
                step="0.1"
                min="-20"
                max="100"
                value={formState.temperature}
                onChange={(e) => handleFieldChange("temperature", e.target.value)}
                placeholder="24.5"
                className={`mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.temperature ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.temperature && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.temperature}</p>
              )}
            </div>

            {/* TDS */}
            <div>
              <label htmlFor="record-tds" className="block text-xs font-semibold text-slate-700">
                TDS (ppm · Max {thresholds.tdsMax})
              </label>
              <input
                id="record-tds"
                type="number"
                step="1"
                min="0"
                max="10000"
                value={formState.tds}
                onChange={(e) => handleFieldChange("tds", e.target.value)}
                placeholder="245"
                className={`mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.tds ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.tds && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.tds}</p>
              )}
            </div>

            {/* Notes */}
            <div className="sm:col-span-2">
              <label htmlFor="record-notes" className="block text-xs font-semibold text-slate-700">
                Operator Notes (Optional)
              </label>
              <input
                id="record-notes"
                type="text"
                value={formState.notes}
                onChange={(e) => handleFieldChange("notes", e.target.value)}
                placeholder="Routine grab-sample check or post-backwash verification"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                  fieldErrors.notes ? "border-red-400 bg-red-50/40" : "border-slate-200"
                }`}
              />
              {fieldErrors.notes && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.notes}</p>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-col justify-between gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
            <div className="text-xs text-slate-600">
              {previewWqi ? (
                <span>
                  Calculated WQI:{" "}
                  <strong className="font-mono text-sky-700 tabular-nums">
                    {previewWqi.wqi}/100
                  </strong>{" "}
                  ({previewWqi.info.label})
                </span>
              ) : (
                <span>WQI and health status are calculated automatically from sensor readings.</span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={closeForm}
                disabled={saving}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingRecord ? "Save Changes" : "Insert Record"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search, Filter & Persisted Table */}
      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1 max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by node ID, location, or notes..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-sky-400 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(["All", "Normal", "Warning", "Critical"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    statusFilter === status
                      ? "bg-white text-sky-700 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {filteredRecords.length} record{filteredRecords.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
              <span>Querying Supabase database...</span>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
                <Database className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-800">
                {health?.connected
                  ? "No water quality records found"
                  : "Supabase connection required"}
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                {health?.connected
                  ? "Use Capture Live ESP32 or New Record to insert your first persisted water-quality sample."
                  : "Configure SUPABASE_URL and SUPABASE_ANON_KEY in Settings > Secrets, then click Refresh to load your live Supabase records."}
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="px-4 py-3">Recorded</th>
                  <th className="px-4 py-3">Node & Location</th>
                  <th className="px-3 py-3 text-right">pH</th>
                  <th className="px-3 py-3 text-right">Turbidity</th>
                  <th className="px-3 py-3 text-right">Temp</th>
                  <th className="px-3 py-3 text-right">TDS</th>
                  <th className="px-3 py-3 text-right">WQI</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((record) => {
                  const confirming = confirmDeleteId === record.id;
                  const isDeleting = deletingId === record.id;
                  return (
                    <tr key={record.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {formatTimestamp(record.recorded_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-semibold text-sky-800">
                          {record.device_id}
                        </div>
                        <div className="text-[11px] text-slate-600">{record.location}</div>
                        {record.notes && (
                          <div className="mt-0.5 max-w-xs truncate text-[11px] text-slate-400">
                            {record.notes}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-slate-800 tabular-nums">
                        {Number(record.ph).toFixed(2)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {Number(record.turbidity).toFixed(2)} NTU
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {Number(record.temperature).toFixed(1)} °C
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {Math.round(Number(record.tds))} ppm
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-sky-700 tabular-nums">
                        {record.wqi}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                            record.status
                          )}`}
                        >
                          {record.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDelete(record)}
                              disabled={isDeleting}
                              className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                            >
                              {isDeleting ? "Deleting..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditRecord(record)}
                              aria-label={`Edit record ${record.device_id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-sky-300 hover:text-sky-700"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(record.id)}
                              aria-label={`Delete record ${record.device_id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-600 hover:border-red-300 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
