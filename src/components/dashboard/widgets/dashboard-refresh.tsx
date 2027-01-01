"use client";

import { useEffect, useRef } from "react";
import { useReadPageAgain } from "@/client/pages";

interface DashboardRefreshProps {
  /** Whether any job is currently running or queued */
  hasRunningJobs: boolean;
  /** Polling interval in ms while a job runs (default: 3000) */
  interval?: number;
  /** Polling interval in ms while nothing runs, so a scheduled run shows up without a reload (default: 30000) */
  idleInterval?: number;
  children: React.ReactNode;
}

/**
 * Wraps the Overview and reads it again: every few seconds while a job runs, every half minute
 * otherwise. A hidden tab does not poll, and catches up as soon
 * as it is visible again.
 */
export function DashboardRefresh({
  hasRunningJobs,
  interval = 3000,
  idleInterval = 30000,
  children,
}: DashboardRefreshProps) {
  const readAgain = useReadPageAgain();
  const wasRunning = useRef(hasRunningJobs);

  useEffect(() => {
    // A run that just ended shows its outcome right away instead of at the next idle tick.
    if (!hasRunningJobs && wasRunning.current) readAgain();
    wasRunning.current = hasRunningJobs;

    const delay = hasRunningJobs ? interval : idleInterval;
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      timer ??= setInterval(readAgain, delay);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stop();
        return;
      }
      readAgain();
      start();
    };

    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [hasRunningJobs, interval, idleInterval, readAgain]);

  return <>{children}</>;
}
