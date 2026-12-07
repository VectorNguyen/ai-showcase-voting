"use client";

import {
  AlertCircle,
  Award,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  Users,
  Vote,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AnimatedNumber,
  PageTransition,
  ShimmerTeamSkeleton,
  StaggerGrid,
  StaggerItem,
} from "@/components/MotionPrimitives";
import { Navbar } from "@/components/Navbar";
import { TeamCard } from "@/components/TeamCard";
import { VoteConfirmModal } from "@/components/VoteConfirmModal";
import { VoterVerifyBar } from "@/components/VoterVerifyBar";
import { api, ApiError } from "@/lib/api";
import type { GeoCoordinates } from "@/lib/geofence";
import type { Group, GroupsResponse, VerifiedVoter, VoteReceipt } from "@/lib/types";

const VOTER_STORAGE_KEY = "ai_modern_voting_verified_voter_v1";

export default function VotingHomePage() {
  const [data, setData] = useState<GroupsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Voter session state (loaded strictly inside useEffect -> zero SSR hydration mismatch)
  const [voter, setVoter] = useState<VerifiedVoter | null>(null);
  const [voterRawInput, setVoterRawInput] = useState<{ fullName: string; mssv: string } | null>(
    null
  );

  // Vote modal state
  const [selectedGroup, setSelectedGroup] = useState<Group | null>(null);
  const [voteSubmitting, setVoteSubmitting] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<VoteReceipt | null>(null);

  const verifyInputRef = useRef<HTMLInputElement | null>(null);

  const fetchGroups = useCallback(async (opts?: { forceRefresh?: boolean; silent?: boolean }) => {
    const forceRefresh = Boolean(opts?.forceRefresh);
    const silent = Boolean(opts?.silent);
    if (!silent) setLoadError(null);
    if (forceRefresh) setRefreshing(true);
    try {
      const res = await api.getGroups(forceRefresh);
      setData(res);
      if (forceRefresh) {
        toast.success("Đã cập nhật danh sách đội thi mới nhất.");
      }
    } catch (err) {
      if (!silent) {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Không thể tải danh sách nhóm dự thi. Vui lòng thử lại."
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchGroups();
    // Auto-refresh team list & live vote counts every 60 seconds
    const timer = window.setInterval(() => {
      void fetchGroups({ silent: true });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchGroups]);

  // Restore saved voter session after mount and re-validate against BE
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(VOTER_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved) as { fullName?: string; mssv?: string };
      if (parsed.fullName && parsed.mssv) {
        const fn = parsed.fullName;
        const ms = parsed.mssv;
        void api
          .verifyVoter(fn, ms)
          .then((verified) => {
            setVoter(verified);
            setVoterRawInput({ fullName: fn, mssv: ms });
          })
          .catch(() => {
            window.sessionStorage.removeItem(VOTER_STORAGE_KEY);
          });
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleVerifyVoter = async (fullName: string, mssv: string) => {
    const verified = await api.verifyVoter(fullName, mssv);
    setVoter(verified);
    setVoterRawInput({ fullName, mssv });
    try {
      window.sessionStorage.setItem(VOTER_STORAGE_KEY, JSON.stringify({ fullName, mssv }));
    } catch {
      // ignore
    }
    toast.success(`Xin chào ${verified.fullName} · ${verified.blockName} (${verified.teamName})`);
  };

  const handleResetVoter = () => {
    setVoter(null);
    setVoterRawInput(null);
    try {
      window.sessionStorage.removeItem(VOTER_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const handleRequireVerify = () => {
    toast.info("Vui lòng nhập Họ và tên + MSSV ở thanh xác thực phía trên trước khi bình chọn.");
    verifyInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => verifyInputRef.current?.focus(), 250);
  };

  const handleConfirmVote = async (location: GeoCoordinates) => {
    if (!selectedGroup || !voter || !voterRawInput) return;
    setVoteSubmitting(true);
    setVoteError(null);
    try {
      const res = await api.castVote(
        voterRawInput.fullName,
        voterRawInput.mssv,
        selectedGroup.id,
        location
      );
      setReceipt(res);
      setVoter((prev) =>
        prev
          ? {
              ...prev,
              alreadyVoted: true,
              votedGroupId: res.targetGroupId,
              votedTeamName: res.targetTeamName,
              receiptCode: res.receiptCode,
              votedAt: res.createdAt,
            }
          : prev
      );
      toast.success(`Đã ghi nhận phiếu bầu cho ${res.targetTeamName}!`);
      await fetchGroups();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Không thể gửi phiếu bầu lúc này.";
      setVoteError(msg);
      toast.error(msg);
      if (err instanceof ApiError && err.code === "ALREADY_VOTED") {
        // Refresh voter state so UI locks immediately
        void api
          .verifyVoter(voterRawInput.fullName, voterRawInput.mssv)
          .then(setVoter)
          .catch(() => {});
      }
    } finally {
      setVoteSubmitting(false);
    }
  };

  const filteredGroups = useMemo(() => {
    const list = data?.groups ?? [];
    const q = searchQuery.trim().toLocaleLowerCase("vi-VN");
    if (!q) return list;
    return list.filter((g) => {
      if (g.teamName.toLocaleLowerCase("vi-VN").includes(q)) return true;
      if (g.blockName.toLocaleLowerCase("vi-VN").includes(q)) return true;
      if (g.topic.toLocaleLowerCase("vi-VN").includes(q)) return true;
      return g.members.some((m) => m.fullName.toLocaleLowerCase("vi-VN").includes(q));
    });
  }, [data, searchQuery]);

  const votingOpen = data?.votingOpen ?? true;

  return (
    <div className="min-h-screen">
      <Navbar votingOpen={votingOpen} hideResults={data?.hideResults} />

      <PageTransition>
        {/* Hero Section */}
        <section className="mb-8 text-center sm:mb-10">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-200">
            <Sparkles className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            Gala Trình Diễn Sản Phẩm · AI Thực Chiến
          </div>

          <h1 className="mx-auto max-w-4xl text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            <span className="gradient-text">Bình Chọn Sản Phẩm Web AI Thực Chiến</span>
          </h1>

          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
            Khám phá các sản phẩm web ứng dụng AI của các đội thi, trải nghiệm bản demo trực tiếp và
            bỏ phiếu công bằng với hệ thống xác thực sinh viên thời gian thực.
          </p>

          {/* Live KPI Cards */}
          <div className="mx-auto mt-7 grid max-w-4xl grid-cols-3 gap-3 sm:gap-5">
            <div className="glass-panel rounded-2xl p-3.5 text-left sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 sm:text-xs">
                  Tổng phiếu
                </span>
                <Vote className="hidden h-4 w-4 text-indigo-400 sm:block" aria-hidden="true" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <AnimatedNumber
                  value={data?.stats.totalVotes ?? 0}
                  className="text-xl font-extrabold text-white sm:text-3xl"
                />
                <span className="font-mono text-xs text-slate-400 sm:text-sm">
                  /{data?.stats.totalEligibleVoters ?? 0}
                </span>
              </div>
              <p className="mt-1 hidden text-xs text-slate-400 sm:block">Phiếu hợp lệ ghi nhận</p>
            </div>

            <div className="glass-panel rounded-2xl p-3.5 text-left sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 sm:text-xs">
                  Nhóm thi
                </span>
                <Users className="hidden h-4 w-4 text-cyan-400 sm:block" aria-hidden="true" />
              </div>
              <div className="mt-1.5">
                <AnimatedNumber
                  value={data?.stats.totalGroups ?? 0}
                  className="text-xl font-extrabold text-white sm:text-3xl"
                />
              </div>
              <p className="mt-1 hidden text-xs text-slate-400 sm:block">
                {data?.stats.totalMembers ?? 0} thành viên tham gia
              </p>
            </div>

            <div className="glass-panel rounded-2xl p-3.5 text-left sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 sm:text-xs">
                  Tham gia
                </span>
                <TrendingUp className="hidden h-4 w-4 text-emerald-400 sm:block" aria-hidden="true" />
              </div>
              <div className="mt-1.5">
                <AnimatedNumber
                  value={data?.stats.participationRate ?? 0}
                  decimals={1}
                  suffix="%"
                  className="text-xl font-extrabold text-emerald-300 sm:text-3xl"
                />
              </div>
              <p className="mt-1 hidden text-xs text-slate-400 sm:block">Tỷ lệ cử tri đã vote</p>
            </div>
          </div>
        </section>

        {/* Closed Portal Banner */}
        {!loading && data && !data.votingOpen && (
          <div
            role="status"
            className="mb-6 flex items-center gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3.5 text-sm text-rose-100"
          >
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
            <span>
              <strong>Cổng bình chọn hiện đang đóng.</strong> Bạn vẫn có thể xem thông tin các nhóm
              và theo dõi Bảng xếp hạng.
            </span>
          </div>
        )}

        {/* Voter Identity Verification Bar */}
        <div className="mb-8">
          <VoterVerifyBar
            voter={voter}
            onVerify={handleVerifyVoter}
            onResetVoter={handleResetVoter}
            inputRef={verifyInputRef}
          />
        </div>

        {/* Search Toolbar */}
        <section aria-label="Danh sách các nhóm dự thi" className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <Award className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              <h2 className="text-lg font-bold text-white sm:text-xl">
                Danh Sách Các Nhóm Dự Thi ({filteredGroups.length})
              </h2>
              {data?.lastSyncedAt && (
                <span className="text-xs text-slate-400">
                  · Tự cập nhật mỗi phút
                </span>
              )}
            </div>

            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Tìm nhóm, đề tài hoặc thành viên"
                  placeholder="Tìm nhóm, đề tài, thành viên..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/12 bg-slate-900/75 py-2 pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>
              <button
                type="button"
                onClick={() => void fetchGroups({ forceRefresh: true })}
                disabled={refreshing || loading}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-indigo-400/30 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {refreshing ? "Đang cập nhật..." : "Cập nhật danh sách"}
              </button>
            </div>
          </div>

          {/* States: Loading / Error / Empty / Grid */}
          {loading ? (
            <ShimmerTeamSkeleton />
          ) : loadError ? (
            <div
              role="alert"
              className="glass-panel rounded-2xl border-rose-500/30 p-8 text-center"
            >
              <AlertCircle className="mx-auto mb-3 h-10 w-10 text-rose-400" aria-hidden="true" />
              <h3 className="text-base font-bold text-white">Không thể tải dữ liệu</h3>
              <p className="mt-1 text-sm text-slate-300">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void fetchGroups();
                }}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Thử lại
              </button>
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center">
              <p className="text-base font-semibold text-white">
                Không tìm thấy nhóm nào khớp từ khóa &ldquo;{searchQuery}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="mt-3 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-4 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
              >
                Xóa bộ lọc tìm kiếm
              </button>
            </div>
          ) : (
            <StaggerGrid className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredGroups.map((group) => (
                <StaggerItem key={group.id} className="h-full">
                  <TeamCard
                    group={group}
                    voter={voter}
                    votingOpen={votingOpen}
                    onSelectVote={(g) => {
                      setVoteError(null);
                      setReceipt(null);
                      setSelectedGroup(g);
                    }}
                    onRequireVerify={handleRequireVerify}
                  />
                </StaggerItem>
              ))}
            </StaggerGrid>
          )}
        </section>

        <footer className="mt-16 border-t border-white/[0.08] pt-6 text-center text-xs text-slate-400">
          Hệ thống Bình Chọn Sản Phẩm Web · AI Thực Chiến · Minh bạch &amp; Chống gian lận thời gian
          thực
        </footer>
      </PageTransition>

      <VoteConfirmModal
        targetGroup={selectedGroup}
        voter={voter}
        receipt={receipt}
        submitting={voteSubmitting}
        errorMessage={voteError}
        onConfirm={handleConfirmVote}
        onClose={() => {
          setSelectedGroup(null);
          setReceipt(null);
          setVoteError(null);
        }}
      />
    </div>
  );
}
