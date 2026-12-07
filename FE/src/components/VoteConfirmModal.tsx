"use client";

import confetti from "canvas-confetti";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Vote,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkCampusGeofence,
  formatDistanceVi,
  type GeoCoordinates,
} from "@/lib/geofence";
import type { Group, VerifiedVoter, VoteReceipt } from "@/lib/types";

interface VoteConfirmModalProps {
  targetGroup: Group | null;
  voter: VerifiedVoter | null;
  receipt: VoteReceipt | null;
  submitting: boolean;
  errorMessage: string | null;
  onConfirm: (location: GeoCoordinates) => Promise<void>;
  onClose: () => void;
}

type GeoState =
  | { status: "checking" }
  | { status: "inside"; coords: GeoCoordinates; distanceMeters: number }
  | { status: "outside"; coords: GeoCoordinates; distanceMeters: number; message: string }
  | { status: "error"; message: string };

export function VoteConfirmModal({
  targetGroup,
  voter,
  receipt,
  submitting,
  errorMessage,
  onConfirm,
  onClose,
}: VoteConfirmModalProps) {
  const reduced = useReducedMotion();
  const isOpen = Boolean(targetGroup || receipt);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [geoState, setGeoState] = useState<GeoState>({ status: "checking" });

  const requestLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoState({
        status: "error",
        message:
          "Trình duyệt không hỗ trợ định vị GPS. Vui lòng dùng trình duyệt có định vị tại ĐH FPT — Khu Công nghệ Cao TP.HCM.",
      });
      return;
    }
    setGeoState({ status: "checking" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: GeoCoordinates = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        const check = checkCampusGeofence(coords);
        if (check.ok) {
          setGeoState({ status: "inside", coords, distanceMeters: check.distanceMeters });
        } else {
          setGeoState({
            status: "outside",
            coords,
            distanceMeters: check.distanceMeters ?? 0,
            message: check.message,
          });
        }
      },
      (err) => {
        const msg =
          err.code === err.PERMISSION_DENIED
            ? "Bạn đã từ chối quyền định vị. Vui lòng bật quyền Vị trí (Location) cho trang web để xác nhận bạn đang ở ĐH FPT — Khu Công nghệ Cao TP.HCM."
            : "Không thể lấy tọa độ GPS lúc này. Vui lòng bật GPS và thử định vị lại.";
        setGeoState({ status: "error", message: msg });
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }
    );
  }, []);

  useEffect(() => {
    if (targetGroup && voter && !receipt) {
      requestLocation();
    }
  }, [targetGroup, voter, receipt, requestLocation]);

  // Fire confetti when receipt appears
  useEffect(() => {
    if (!receipt || reduced) return;
    const fire = () => {
      void confetti({
        particleCount: 70,
        spread: 72,
        origin: { y: 0.62 },
        colors: ["#6366F1", "#8B5CF6", "#22D3EE", "#F59E0B", "#10B981"],
      });
    };
    fire();
    const timer = setTimeout(fire, 260);
    return () => clearTimeout(timer);
  }, [receipt, reduced]);

  // Escape key & focus management
  useEffect(() => {
    if (!isOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, submitting, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="vote-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={() => {
            if (!submitting) onClose();
          }}
        >
          <motion.div
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel-elevated relative w-full max-w-md rounded-2xl border-white/15 p-6 shadow-2xl shadow-indigo-950/60"
          >
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Đóng hộp thoại"
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            {receipt ? (
              <div className="space-y-5 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 shadow-lg shadow-emerald-500/20">
                  <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                </div>

                <div>
                  <h2 id="vote-modal-title" className="text-xl font-bold text-white">
                    Bình chọn thành công!
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-300">
                    Phiếu bầu của bạn đã được ghi nhận an toàn cho{" "}
                    <strong className="text-cyan-300">
                      {receipt.targetTeamName} ({receipt.targetBlockName})
                    </strong>
                    .
                  </p>
                </div>

                {/* Official Vote Receipt Card */}
                <div className="rounded-xl border border-indigo-400/30 bg-slate-950/75 p-4 text-left">
                  <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider text-indigo-300">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Biên nhận bình chọn
                    </span>
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                      VERIFIED
                    </span>
                  </div>
                  <dl className="space-y-1.5 text-xs sm:text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Mã xác thực:</dt>
                      <dd className="font-mono font-bold text-cyan-300">{receipt.receiptCode}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Cử tri (ẩn danh):</dt>
                      <dd className="font-mono text-slate-200">{receipt.mssvMasked}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Nhóm bình chọn:</dt>
                      <dd className="font-semibold text-white">{receipt.targetTeamName}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Thời gian:</dt>
                      <dd className="font-mono text-slate-300">
                        {new Date(receipt.createdAt).toLocaleTimeString("vi-VN", {
                          hour12: false,
                        })}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <Link
                    href="/leaderboard"
                    className="cta-gradient flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20"
                  >
                    <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Bảng xếp hạng
                  </Link>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] flex-1 whitespace-nowrap rounded-xl border border-white/15 bg-slate-800/80 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-700/80 hover:text-white"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            ) : targetGroup && voter ? (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-indigo-400/35 bg-indigo-500/15 text-indigo-300">
                    <Vote className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 id="vote-modal-title" className="text-lg font-bold text-white">
                      Xác nhận bỏ phiếu
                    </h2>
                    <p className="text-xs text-slate-400">
                      Hành động này không thể thay đổi sau khi xác nhận
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-slate-950/70 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Bạn đang bình chọn cho
                  </p>
                  <p className="mt-1 text-lg font-bold text-white">
                    {targetGroup.teamName}{" "}
                    <span className="text-sm font-medium text-indigo-300">
                      ({targetGroup.blockName})
                    </span>
                  </p>
                  {targetGroup.topic && (
                    <p className="mt-1 text-sm text-cyan-200/90">{targetGroup.topic}</p>
                  )}
                  <div className="mt-3 border-t border-white/[0.06] pt-3 text-xs text-slate-300">
                    Cử tri: <strong>{voter.fullName}</strong> (
                    <span className="font-mono text-cyan-300">{voter.mssv}</span>)
                  </div>
                </div>

                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>
                    Mỗi MSSV chỉ được bình chọn <strong>duy nhất 1 lần</strong>. Hệ thống sẽ khóa
                    quyền bình chọn ngay sau khi ghi nhận phiếu này.
                  </span>
                </div>

                {/* FPT University HCMC Geofence Verification */}
                {geoState.status === "checking" ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-indigo-400/30 bg-indigo-500/10 p-3 text-xs text-indigo-200">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-300" aria-hidden="true" />
                    <span>Đang xác thực vị trí tại ĐH FPT — Khu Công nghệ Cao TP.HCM...</span>
                  </div>
                ) : geoState.status === "inside" ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                    <div className="flex items-start gap-2">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span>
                        <strong>Hợp lệ vị trí:</strong> Đang ở trong khu vực ĐH FPT — Khu Công nghệ Cao TP.HCM (~{formatDistanceVi(geoState.distanceMeters)}).
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    role="alert"
                    className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/12 p-3 text-xs text-rose-200"
                  >
                    <div className="flex items-start gap-2">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                      <span>{geoState.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={requestLocation}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      Định vị lại
                    </button>
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-2.5 text-sm text-rose-200"
                  >
                    {errorMessage}
                  </div>
                )}

                <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={submitting}
                    className="min-h-[44px] flex-1 rounded-xl border border-white/15 bg-slate-800/80 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-700/80 hover:text-white disabled:opacity-50"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (geoState.status === "inside") {
                        void onConfirm(geoState.coords);
                      }
                    }}
                    disabled={submitting || geoState.status !== "inside"}
                    data-testid="confirm-vote-submit"
                    className="cta-gradient flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Vote className="h-4 w-4" aria-hidden="true" />
                    {submitting ? "Đang ghi phiếu..." : "Xác nhận bình chọn"}
                  </button>
                </div>
              </div>
            ) : null}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
