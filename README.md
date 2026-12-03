# Murazo

Murazo è una whiteboard collaborativa ispirata a Miro, costruita con Next.js, React, Konva e Zustand. Permette di creare board illimitate, disegnare forme, scrivere testo formattato, incollare immagini e organizzare il tutto in frame, con salvataggio automatico su un database SQLite locale.

## Funzionalità

- **Board illimitate** con titolo modificabile, elenco delle board e salvataggio automatico (debounce di 700 ms).
- **Pan e zoom** della tela con rotella del mouse.
- **Post-it** colorati con testo modificabile.
- **Forme**: rettangoli, ellissi e cerchi, con colore di riempimento/bordo, emoticon centrale e testo a lato.
- **Testo formattato**: dimensione, grassetto, corsivo, sottolineato, colore e allineamento.
- **Linee e connettori** con stile pieno/tratteggiato/punteggiato, frecce e aggancio alle forme.
- **Frame** per raggruppare visivamente aree della board.
- **Immagini**: upload, incolla dagli appunti (`Ctrl/Cmd + V`), copia negli appunti (`Ctrl/Cmd + C`), ridimensionamento e spostamento.
- **Presenza**: elenco delle sessioni attive sulla board con avatar e heartbeat.
- **Selezione multipla** con trasformazione, riordino dei livelli, eliminazione con `Delete`/`Backspace`.

> Nota: la presenza è indicata tramite sessioni con heartbeat, ma la sincronizzazione delle modifiche in tempo reale tra utenti non è ancora implementata. Il salvataggio è per board e l'ultima scrittura vince.

## Stack tecnico

| Area | Tecnologia |
| --- | --- |
| Framework | Next.js 16.5 (App Router, Turbopack) |
| UI | React 19, Tailwind CSS 4 |
| Canvas | Konva 10 + react-konva 19 |
| Stato | Zustand 5 |
| Persistenza | SQLite tramite `node:sqlite` (`DatabaseSync`) |
| Icone | lucide-react |
| ID | nanoid |

## Requisiti

- **Node.js 24+** (consigliato). Il minimo è Node.js 22.5, necessario per `node:sqlite`.
- **Yarn 1.22** tramite Corepack (`packageManager` è dichiarato in `package.json`).

## Avvio in locale

```bash
corepack enable
corepack yarn install
corepack yarn dev
```

Apri [http://localhost:3000](http://localhost:3000).

## Script

| Comando | Descrizione |
| --- | --- |
| `corepack yarn dev` | Avvia il server di sviluppo |
| `corepack yarn build` | Build di produzione |
| `corepack yarn start` | Avvia la build di produzione |
| `corepack yarn lint` | Esegue ESLint |
| `npx tsc --noEmit` | Controllo dei tipi TypeScript |

## Configurazione

Variabili d'ambiente opzionali:

| Variabile | Default | Descrizione |
| --- | --- | --- |
| `MURAZO_DB` | `data/murazo.db` | Percorso del database SQLite |
| `MURAZO_UPLOADS_DIR` | `data/uploads` | Cartella in cui vengono salvate le immagini caricate |

I file `.env*` sono ignorati da Git.

## Persistenza

- Il database SQLite usa la modalità WAL e contiene le tabelle `boards`, `elements` e `sessions`.
- Gli elementi della board vengono salvati come JSON con un indice di profondità (`z`).
- Le immagini vengono salvate su disco (max 20 MB) e servite da `/api/uploads/[id]`; nella board viene memorizzato solo l'URL.
- La cartella `data/` (database e upload) è esclusa dal repository.

## API

| Metodo | Endpoint | Descrizione |
| --- | --- | --- |
| `GET` | `/api/boards` | Elenco delle board |
| `POST` | `/api/boards` | Crea una board |
| `GET` | `/api/boards/[id]` | Dettaglio board con elementi e viewport |
| `PUT` | `/api/boards/[id]` | Salva titolo, viewport ed elementi |
| `DELETE` | `/api/boards/[id]` | Elimina una board |
| `GET` | `/api/boards/[id]/sessions` | Sessioni attive sulla board |
| `POST` | `/api/boards/[id]/sessions` | Crea una sessione |
| `PATCH` | `/api/sessions/[id]` | Heartbeat della sessione |
| `DELETE` | `/api/sessions/[id]` | Chiude la sessione |
| `POST` | `/api/uploads` | Carica un'immagine |
| `GET` | `/api/uploads/[id]` | Serve un'immagine caricata |

## Struttura del progetto

```text
src/
  app/
    page.tsx                 # Home con elenco e creazione board
    board/[id]/              # Vista board e logica di autosave/presence
    api/                     # Route handler delle API
    layout.tsx
    globals.css
  components/
    canvas/CanvasBoard.tsx   # Stage Konva, strumenti, rendering elementi
    ui/Toolbar.tsx           # Selezione strumenti
    ui/PropertiesPanel.tsx   # Proprietà dell'elemento selezionato
    ui/BoardHeader.tsx       # Titolo, stato salvataggio, sessioni
  lib/
    db.ts                    # SQLite, board, elementi e sessioni
    uploads.ts               # Storage delle immagini
    boards-client.ts         # Client API delle board
    images-client.ts         # Appunti e upload immagini
  store/useBoardStore.ts     # Stato Zustand della board
  types/                     # Tipi degli elementi e delle API
data/                        # SQLite e upload (ignorata da Git)
logo/logo.jpg                # Logo sorgente
public/logo.png              # Logo usato dall'app
```

## Aggiungere un nuovo tipo di elemento

1. Aggiungi il tipo in `src/types/index.ts` e includilo nell'unione `CanvasElement`.
2. Aggiungi lo stato e le azioni necessarie in `src/store/useBoardStore.ts`.
3. Aggiungi il rendering in `src/components/canvas/CanvasBoard.tsx`.
4. Aggiungi lo strumento in `src/components/ui/Toolbar.tsx`.
5. Aggiungi i controlli in `src/components/ui/PropertiesPanel.tsx`.

## Licenza

[MIT](./LICENSE)
