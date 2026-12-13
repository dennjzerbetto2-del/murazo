"use client";

import { useEffect, useState } from "react";

/**
 * Orologio locale condiviso dalle UI che devono reagire alla scadenza del
 * timer (mascheramento testi, pannelli). Il tick è indipendente dalla rete:
 * ogni client calcola da sé il tempo rimanente a partire da `endsAt`.
 */
export function useTimerNow(intervalMs = 500): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return now;
}
