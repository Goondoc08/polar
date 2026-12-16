import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { openCases } from '../domain/cases';
import { db } from '../db/db';
import { describePerk } from '../domain/perks';
import { weakestTrait } from '../domain/traits';
import { formatFrancs, francWord } from '../domain/format';
import { GEAR_SLOTS } from '../domain/types';
import type { CatalogItem, GearSlot, InventoryRow, TraitId } from '../domain/types';
import { itemCatalog } from '../seed';
import { buyItem, equipItem, openParcel, unequipItem } from '../services/gear';
import { useSnapshot } from '../hooks/useSnapshot';
import type { Snapshot } from '../services/snapshot';
import { Bar } from '../components/Bar';
import { Detective } from '../components/Detective';
import { GearIcon, RARITY_LABEL, SLOT_LABEL } from '../components/GearIcon';
import { Sheet } from '../components/Sheet';
import { Stamp } from '../components/Stamp';
import { Empty, ErrorState, Loading } from '../components/States';
import '../styles/dossier.css';

const CATALOG = new Map(itemCatalog.items.map((i) => [i.id, i]));
const TRAIT_STEPS = 20;

const WEAKEST_TAIL: Record<TraitId, string> = {
  lexicon: 'practise vocabulary',
  ear: 'practise listening',
  grit: 'meet your cycle target',
  logic: 'practise grammar',
  insight: 'practise reading',
  charm: 'practise situations',
};

type Sheeted =
  | { kind: 'slot'; slot: GearSlot }
  | { kind: 'item'; item: CatalogItem }
  | { kind: 'buy'; item: CatalogItem; bought: InventoryRow | null };

type Reveal =
  | { phase: 'wrapped' }
  | { phase: 'opened'; item: CatalogItem | null; francs: number; row: InventoryRow | null };

function message(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

function ItemFacts({ item }: { item: CatalogItem }) {
  return (
    <span className="gear-line__text">
      <span className="gear-line__name">{item.name}</span>
      <span className="small muted">
        {RARITY_LABEL[item.rarity]} {SLOT_LABEL[item.slot].toLowerCase()}
      </span>
      <span className="small">{describePerk(item.perk)}</span>
    </span>
  );
}

function TraitMeter({ value, label }: { value: number | null; label: string }) {
  return (
    <div
      className="meter"
      role="img"
      aria-label={value === null ? `${label}: untrained` : `${label}: ${value} of ${TRAIT_STEPS}`}
    >
      {Array.from({ length: TRAIT_STEPS }, (_, i) => (
        <i key={i} className={value !== null && i < value ? 'meter__step meter__step--on' : 'meter__step'} />
      ))}
    </div>
  );
}

export default function Dossier() {
  const { snapshot, error } = useSnapshot();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<Sheeted | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot) return <main className="page"><Loading label="Opening the dossier…" /></main>;
  const snap: Snapshot = snapshot;

  const { settings, rank, cycle } = snap;
  const rowFor = (itemId: string): InventoryRow | undefined => snap.inventory.find((r) => r.itemId === itemId);
  const owned = snap.inventory
    .map((row) => ({ row, item: CATALOG.get(row.itemId) }))
    .filter((o): o is { row: InventoryRow; item: CatalogItem } => !!o.item)
    .sort((a, b) => a.row.acquiredAt - b.row.acquiredAt);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    try {
      await action();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  }

  const closeSheet = () => {
    setSheet(null);
    setProblem('');
  };

  /** Equip / Unequip button and perk text for one owned item. */
  function EquipButton({ row, item }: { row: InventoryRow; item: CatalogItem }) {
    const on = row.equippedSlot !== null;
    return (
      <button
        type="button"
        className={on ? 'btn' : 'btn btn--primary'}
        disabled={busy}
        aria-label={`${on ? 'Unequip' : 'Equip'} ${item.name}`}
        onClick={() => run(() => (on ? unequipItem(db, row.id) : equipItem(db, row.id)))}
      >
        {on ? 'Unequip' : 'Equip'}
      </button>
    );
  }

  function renderSheet() {
    if (!sheet) return null;
    if (sheet.kind === 'slot') {
      const list = owned.filter((o) => o.item.slot === sheet.slot);
      return (
        <Sheet label={`${SLOT_LABEL[sheet.slot]} slot`} onClose={closeSheet}>
          <h2>{SLOT_LABEL[sheet.slot]}</h2>
          {problem ? <p role="alert">{problem}</p> : null}
          {list.length === 0 ? (
            <p className="muted">You own nothing for this slot yet. Open a parcel or visit the back room.</p>
          ) : (
            <ul className="plain-list">
              {list.map(({ row, item }) => (
                <li key={row.id} className="gear-line">
                  <GearIcon item={item} />
                  <ItemFacts item={item} />
                  <EquipButton row={row} item={item} />
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="btn btn--quiet" onClick={closeSheet}>
            Close
          </button>
        </Sheet>
      );
    }
    if (sheet.kind === 'item') {
      const item = sheet.item;
      const row = rowFor(item.id);
      return (
        <Sheet label={item.name} onClose={closeSheet}>
          <div className="row">
            <GearIcon item={item} size={72} />
            <div className="stack">
              <h2>{item.name}</h2>
              <p className="small muted">
                {RARITY_LABEL[item.rarity]} {SLOT_LABEL[item.slot].toLowerCase()}
              </p>
            </div>
          </div>
          <p>{item.description}</p>
          <p className="small">{describePerk(item.perk)}</p>
          {problem ? <p role="alert">{problem}</p> : null}
          {row ? <EquipButton row={row} item={item} /> : null}
          <button type="button" className="btn btn--quiet" onClick={closeSheet}>
            Close
          </button>
        </Sheet>
      );
    }
    // buy
    const item = sheet.item;
    const bought = sheet.bought;
    const live = bought ? (snap.inventory.find((r) => r.id === bought.id) ?? bought) : undefined;
    return (
      <Sheet label={`Buy ${item.name}`} onClose={closeSheet}>
        <div className="row">
          <GearIcon item={item} size={72} />
          <div className="stack">
            <h2>{item.name}</h2>
            <p className="small muted">
              {RARITY_LABEL[item.rarity]} {SLOT_LABEL[item.slot].toLowerCase()}
            </p>
          </div>
        </div>
        <p>{item.description}</p>
        <p className="small">{describePerk(item.perk)}</p>
        {problem ? <p role="alert">{problem}</p> : null}
        {bought ? (
          <>
            <p className="accent" role="status">
              Yours now.
            </p>
            {live ? <EquipButton row={live} item={item} /> : null}
          </>
        ) : (
          <>
            <p>
              Buy for <strong>{formatFrancs(item.price)}</strong>? You have {formatFrancs(snap.francs)}.
            </p>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const row = await buyItem(db, item.id, Date.now());
                  setSheet({ kind: 'buy', item, bought: row });
                })
              }
            >
              Confirm purchase
            </button>
          </>
        )}
        <button type="button" className="btn btn--quiet" onClick={closeSheet}>
          {bought ? 'Close' : 'Cancel'}
        </button>
      </Sheet>
    );
  }

  function renderReveal() {
    if (!reveal) return null;
    const done = () => setReveal(null);
    if (reveal.phase === 'wrapped') {
      return (
        <div className="moment" role="dialog" aria-modal="true" aria-label="Parcel">
          <button
            type="button"
            className="parcel-glyph"
            disabled={busy}
            aria-label="Open the parcel"
            onClick={() =>
              run(async () => {
                const res = await openParcel(db, Date.now());
                const row = res.item
                  ? ((await db.inventory.where('itemId').equals(res.item.id).first()) ?? null)
                  : null;
                setReveal({ phase: 'opened', item: res.item, francs: res.francs, row });
              })
            }
          >
            <svg viewBox="0 0 120 100" width="160" height="134" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 30 L60 14 L108 30 L108 84 L60 98 L12 84 Z" />
              <path d="M12 30 L60 46 L108 30" />
              <path d="M60 46 V98" />
              <path d="M44 20 L60 46 L76 20" />
              <path d="M52 62 H68" strokeDasharray="2 4" />
            </svg>
          </button>
          <p className="label">A parcel has arrived</p>
          <p className="muted">Tap to open</p>
          {problem ? <p role="alert">{problem}</p> : null}
          <button type="button" className="btn btn--quiet" onClick={done}>
            Not now
          </button>
        </div>
      );
    }
    const { item, francs, row } = reveal;
    if (!item) {
      return (
        <div className="moment" role="dialog" aria-modal="true" aria-label="Parcel opened">
          <p className="moment__text">
            Nothing new in this one — the dealer paid you {formatFrancs(francs)} instead.
          </p>
          <button type="button" className="btn btn--primary" onClick={done}>
            Done
          </button>
        </div>
      );
    }
    return (
      <div className="moment" role="dialog" aria-modal="true" aria-label="Parcel opened">
        <GearIcon item={item} size={140} />
        <h2 className="moment__title">{item.name}</h2>
        <p className="label">
          {RARITY_LABEL[item.rarity]} {SLOT_LABEL[item.slot].toLowerCase()}
        </p>
        <p>{describePerk(item.perk)}</p>
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="stack moment__actions">
          {row ? (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await equipItem(db, row.id);
                  done();
                })
              }
            >
              Equip now
            </button>
          ) : null}
          <button type="button" className="btn" onClick={done}>
            Keep in inventory
          </button>
        </div>
      </div>
    );
  }

  const weakest = weakestTrait(snap.traits);
  const closed = [...snap.closedCases].sort((a, b) => b.closedAt - a.closedAt);
  const situations = snap.nodes.filter((n) => n.type === 'situation').length;
  const stillOpen = Math.max(0, situations - closed.length);
  const atTop = rank.xpForNext === 0;
  const open = openCases(snap.nodes, snap.rewards);
  const lockedIds = new Set(snap.views.filter((v) => v.status === 'locked').map((v) => v.node.id));

  function buyReason(item: CatalogItem): string | null {
    if (snap.ownedItemIds.has(item.id)) return 'Owned';
    if (rank.rank < item.rankRequired) return `Rank ${item.rankRequired} needed`;
    if (snap.francs < item.price) return `Need ${item.price - snap.francs} more ${francWord(item.price - snap.francs)}`;
    return null;
  }

  return (
    <main className="page dossier">
      <header className="stack dossier__head">
        <p className="label">{settings.detectiveName || 'Unnamed detective'}</p>
        <h1 className="dossier__rank">
          Rank {rank.rank}, {rank.title}
        </h1>
        {atTop ? (
          <p className="small muted">Top rank reached</p>
        ) : (
          <>
            <Bar value={rank.xpIntoRank} max={rank.xpForNext} label="XP toward next rank" />
            <p className="small muted">
              {rank.xpIntoRank} / {rank.xpForNext} XP to rank {rank.rank + 1}
            </p>
          </>
        )}
        <div className="row row--between dossier__facts">
          <p>
            <span className="label">Purse</span>
            <br />
            <strong className="dossier__num" data-testid="francs">{formatFrancs(snap.francs)}</strong>
          </p>
          <p>
            Streak: {snap.streak} {snap.streak === 1 ? 'cycle' : 'cycles'}
            {snap.wardCharged !== null ? (
              <>
                <br />
                <span className="small muted">Ward {snap.wardCharged ? 'charged' : 'recharging'}</span>
              </>
            ) : null}
          </p>
        </div>
      </header>

      <div className="rule" />

      <section className="stack" aria-label="Gear">
        <h2>Gear</h2>
        <div className="dossier__gear">
          <div className="dossier__figure">
            <Detective size={104} equipped={snap.equipped} />
          </div>
          <ul className="plain-list dossier__slots">
            {GEAR_SLOTS.map((slot) => {
              const item = snap.equipped[slot];
              return (
                <li key={slot}>
                  <button
                    type="button"
                    className="slot-btn"
                    aria-label={`${SLOT_LABEL[slot]} slot`}
                    onClick={() => setSheet({ kind: 'slot', slot })}
                  >
                    {item ? <GearIcon item={item} size={44} /> : <span className="slot-btn__empty" aria-hidden="true" />}
                    <span className="slot-btn__text">
                      <span className="label">{SLOT_LABEL[slot]}</span>
                      <span>{item ? item.name : 'Empty'}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {snap.parcels > 0 ? (
        <button
          type="button"
          className="btn btn--primary btn--block"
          onClick={() => {
            setProblem('');
            setReveal({ phase: 'wrapped' });
          }}
        >
          Open parcel ({snap.parcels})
        </button>
      ) : null}

      <div className="rule" />

      <section className="stack" aria-label="Traits">
        <h2>Traits</h2>
        <ul className="plain-list">
          {snap.traits.map((t) => (
            <li key={t.id} className="trait" data-trait={t.id} data-trained={t.value !== null}>
              <div className="row row--between">
                <strong>{t.label}</strong>
                <span className={t.value === null ? 'small muted' : 'small'}>
                  {t.value === null ? 'Untrained' : `${t.value} / ${TRAIT_STEPS}`}
                </span>
              </div>
              <p className="small muted">{t.reflects}</p>
              <TraitMeter value={t.value} label={t.label} />
            </li>
          ))}
        </ul>
        <p>
          {weakest
            ? `Weakest: ${weakest.label} — ${WEAKEST_TAIL[weakest.id]}.`
            : 'Practise to reveal your weakest trait.'}
        </p>
      </section>

      <div className="rule" />

      <section className="stack" aria-label="Inventory">
        <h2>Inventory</h2>
        {owned.length === 0 ? (
          <Empty title="Nothing owned yet" body="Earn parcels or buy from the back room." />
        ) : (
          <ul className="plain-list inv-grid">
            {owned.map(({ row, item }) => (
              <li key={row.id}>
                <button type="button" className="inv-cell" onClick={() => setSheet({ kind: 'item', item })}>
                  <GearIcon item={item} size={56} />
                  <span className="inv-cell__name">{item.name}</span>
                  <span className="small muted">
                    {RARITY_LABEL[item.rarity]}
                    {row.equippedSlot ? ' · Equipped' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="rule" />

      <section className="stack" aria-label="The back room">
        <h2>The back room</h2>
        <p className="small muted">
          {cycle.daysLeft > 0
            ? `Restocks in ${cycle.daysLeft} ${cycle.daysLeft === 1 ? 'day' : 'days'}`
            : 'Restocks tomorrow'}
        </p>
        {snap.shop.length === 0 ? (
          <p className="muted">The dealer has nothing for you this cycle.</p>
        ) : (
          <ul className="plain-list">
            {snap.shop.map((item) => {
              const reason = buyReason(item);
              return (
                <li key={item.id} className="shop-row" data-item={item.id}>
                  <div className="gear-line">
                    <GearIcon item={item} />
                    <ItemFacts item={item} />
                  </div>
                  <p className="small muted">
                    Rank {item.rankRequired} · <span data-testid="price">{formatFrancs(item.price)}</span>
                  </p>
                  <button
                    type="button"
                    className="btn btn--block"
                    disabled={reason !== null}
                    aria-label={reason ? `${item.name}: ${reason}` : `Buy ${item.name}`}
                    onClick={() => {
                      setProblem('');
                      setSheet({ kind: 'buy', item, bought: null });
                    }}
                  >
                    {reason ?? 'Buy'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="rule" />

      <section className="stack" aria-label="Open cases">
        <h2>Open cases</h2>
        {open.length === 0 ? (
          <p className="muted">Every case is closed.</p>
        ) : (
          <ul className="plain-list">
            {open.map((node) => {
              const locked = lockedIds.has(node.id);
              return (
                <li key={node.id} className="case-row">
                  <p id={`case-${node.id}`}>{node.canDo ?? node.title}</p>
                  {locked && <p className="small muted">Locked. Practise the earlier stops first.</p>}
                  <button
                    type="button"
                    className="btn"
                    disabled={locked}
                    aria-describedby={`case-${node.id}`}
                    onClick={() => navigate(`/conversation/${node.id}`)}
                  >
                    Interview
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="rule" />

      <section className="stack" aria-label="Closed cases">
        <h2>Closed cases</h2>
        {closed.length === 0 ? (
          <p className="muted">No cases closed yet. Master a situation on the map to close its case.</p>
        ) : (
          <ul className="plain-list">
            {closed.map(({ node, closedAt }) => (
              <li key={node.id} className="case-row">
                <p id={`case-${node.id}`}>{node.canDo ?? node.title}</p>
                <Stamp date={closedAt} />
                <button
                  type="button"
                  className="btn"
                  aria-describedby={`case-${node.id}`}
                  onClick={() => navigate(`/conversation/${node.id}`)}
                >
                  Interview
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">
          {stillOpen} {stillOpen === 1 ? 'case' : 'cases'} still open
        </p>
      </section>

      {renderSheet()}
      {renderReveal()}
    </main>
  );
}
