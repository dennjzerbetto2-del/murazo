import { isOwnedByViewer } from "@/lib/ownership";
import type { BoardRole } from "@/store/useBoardStore";
import type { BoardTimer, CanvasElement } from "@/types";

/** Il timer è attivo finché non è scaduto; i tick sono calcolati dal client. */
export function isTimerActive(timer: BoardTimer | null, now = Date.now()): timer is BoardTimer {
  return timer !== null && timer.endsAt > now;
}

export function timerRemainingMs(timer: BoardTimer | null, now = Date.now()): number {
  if (!timer) return 0;
  return Math.max(0, timer.endsAt - now);
}

/** Formato digitale: `MM:SS`, oppure `H:MM:SS` oltre l'ora. */
export function formatTimerClock(ms: number): string {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

/** Elementi il cui contenuto è considerato "testo" ai fini del timer. */
export function isTextualElement(element: CanvasElement): boolean {
  return element.type === "text" || element.type === "sticky";
}

/**
 * Vero quando il contenuto dell'elemento deve essere mascherato per lo
 * spettatore: timer attivo con l'opzione testi nascosti e autore diverso.
 * L'amministratore non fa eccezione: vede solo i testi che ha scritto.
 */
export function isElementRedacted(
  element: CanvasElement,
  timer: BoardTimer | null,
  role: BoardRole,
  guestId: string | null,
  now = Date.now()
): boolean {
  if (!isTextualElement(element)) return false;
  if (!timer || !timer.hideTexts || !isTimerActive(timer, now)) return false;
  return !isOwnedByViewer(element, role, guestId);
}

/**
 * Contesto audio condiviso. Va "sbloccato" con un gesto dell'utente: i browser
 * bloccano l'audio avviato da un timer senza interazione. `primeTimerAudio`
 * viene chiamata al primo pointer down, così la fine del timer può suonare.
 */
let timerAudioContext: AudioContext | null = null;

function getTimerAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;

  if (!timerAudioContext || timerAudioContext.state === "closed") {
    timerAudioContext = new AudioCtor();
  }
  return timerAudioContext;
}

/** Da chiamare su un gesto dell'utente per consentire il suono di fine timer. */
export function primeTimerAudio(): void {
  const context = getTimerAudioContext();
  if (context?.state === "suspended") {
    void context.resume().catch(() => {});
  }
}

/**
 * Suono di fine timer generato con la Web Audio API: nessun file da caricare
 * e nessuna richiesta di rete. Una breve sequenza di note è più riconoscibile
 * di un singolo beep.
 */
export function playTimerChime(): void {
  const context = getTimerAudioContext();
  if (!context) return;

  const play = () => {
    try {
      const start = context.currentTime + 0.05;
      const notes = [880, 1174.7, 880, 659.3];

      notes.forEach((frequency, index) => {
        const at = start + index * 0.22;
        const oscillator = context.createOscillator();
        const gain = context.createGain();

        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.2, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);

        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.22);
      });
    } catch {
      /* audio non disponibile o bloccato dal browser */
    }
  };

  if (context.state === "suspended") {
    void context.resume().then(play).catch(() => play());
  } else {
    play();
  }
}
