// The JS reference engine of the built-in effects — TEST ORACLE (effect isolation F9e, 2026-11-22).
// The game never imports this file: every cast runs its effect's definition (EFFECT_ENGINE=data, the default).
// EFFECT_ENGINE=js | shadow load it (effects.mjs imports it then — no cycle: it imports effect-prims.mjs only), and so do
// the checks (effect-engine-check: flags = EFFECT_RULES_JS, outcomes = resolveEffectJs) and the validator
// (tools/rebalancing-check.mjs prices a flags-only definition by running these flags through resolveEffectJs).
// Moved verbatim from game/effects.mjs; the two Fossilization tables became its flags tileTokenChoice / tokenRetryKeeps.
// Lives in chaosD6-Effects (effects-repo-sync copies effects-data/oracle/).
import { pointBuy, roundHalfUp10, TRAP_POWER, FEATURES, ALL_ELEMS, pickTileTokenElem } from '../../effect-prims.mjs';

// Invisibility (user ruling 2026-11-14): the permanent is destroyed the moment its holder uses Attack or
// Block (a Battle Trance option counts; a Reaver's EP / EM fights as Attack) or starts / goes on casting any
// effect other than Invisibility itself (every emission, instants included). Moving, Posture without a
// cast, Empty Posture / Move, skills and Rule 24 destroy emissions keep it. `rv` = a reveal
// ({action, trance, effect}) or a bonus plan; pure, so every peer agrees.
export function invisibilityBreaks(rv, opts = {}, self = 'effect_invisibility') {
  if (!rv) return false;
  const codes = Array.isArray(rv.trance) && rv.trance.length ? rv.trance : [rv.action];
  if (codes.some(c => c === 'A' || c === 'B')) return true;
  // opts.codes: more codes that break it — a class flag invisBreaks (phase 4; the Reaver's EP / EM fight as Attack).
  const extra = Array.isArray(opts.codes) ? opts.codes : opts.reaver ? ['EP', 'EM'] : [];
  if (extra.length && codes.some(c => extra.includes(c))) return true;
  const eff = rv.effect_id ?? rv.effect?.effect_id ?? null;
  return !!eff && eff !== self;
}

// What each effect does once its last element is emitted. Keys:
//   damage: 'delta' (Rule 21 Σ max(0, caster − defender) per element) | 'pointbuy' (one die per element, Σ)
//   scope: everyone (every living unit within `range`, caster included) | target | all_enemies | all_adjacent | all_seen (every creature in view but me) | self | self_or_ally
//   range: contact distance for `target` (default 1)
//   lock: n            → each hit target loses n actions (doubled when the effect is double-cast, Rule 23 ∀)
//   lockRestOfTurn     → hit target loses the remaining actions of this turn (paper: rest of the round)
//   lockNextTurn       → … and the whole next turn
//   tileToken: {kind, elem} → point-buy token on the target's tile (fire token)
//   selfTileTokens: [elem] → point-buy bonus tokens on the caster's tile (Rule 12 tile token)
//   selfShieldTokens: [elem] → point-buy shield tokens on the caster's tile (Rule 20)
//   statPenalty: [elem] → point-buy penalty token on the target's stat for each elem
//   statBonus: [elem]   → point-buy bonus token on the recipient's stat
//   swapTokens          → recipient: lowest stat −die, highest stat +die
//   healDealt / healIfNoTarget / selfDamageEqual / push / teleportSelf / draw
//   permanent           → the card itself stays in front of the deck (flag perms)
//   shieldElem / disableElem / voidThisAction / zone: 'no_damage' — counter effects; apply this action and (but for The Void) last the turn
//   channel: { stop: 'break' } — general_ux_channeling: the effect becomes a temporary permanent that
//     re-fires its (non-permanent, non-emission) leg every subsequent action until the caster breaks
//     concentration (plays A/B/M/EM or emits an element other than the channel's cost element). State
//     lives in entity.channels on peer.mjs; the resolver re-enters in `_channel_tick: true` mode (no
//     new permanent, no new channel, damage/stat/zone/void applied as usual).
//   trap: { trigger: 'targeted'|'enter', mode: 'damage'|'perm' } — the cast leaves the card as a trap under the caster
//     (Rule 2/4, user spec 2026-10-29). Power 20 per element. 'targeted': fires on the first enemy whose reveal targets the
//     owner while the owner stands on it. 'enter': fires on the first enemy stepping onto the tile. 'damage' = Σ max(0, 20 − victim
//     stat) per element, /10; 'perm' = the owner gains the card as a permanent that afflicts the victim while it stands.
//   trapAttach         → the attached card (cast.attach = {effect_id, elements, card_id}) is the trap's payload (Traps Mastery)
// Effect isolation F2 (2026-11-21) — read by peer.mjs, not by the cast:
//   everyInstant       → cast doubled (∀) it is an instant (one action)
//   everyPermanent     → cast doubled its shield element stays for good (a permanent; it goes with the permanent)
//   permTurns: n       → the permanent vanishes n turns after the one it landed in
//   lockWhileStanding  → its locks hold only while the caster still holds the permanent
//   keepsCastOnDestroy → its holder may emit against a token (Rule 24) without dropping the cast in progress
//   everyWidens        → held doubled, the holder's next cast goes out through it (cast.aura) and it is spent
//   sensesTraps        → while it stands, its holder knows the traps on the six tiles around it
//   altTrap            → with nobody in reach, the attached card becomes an 'enter' trap on a random free tile within 10 (Space Bending)
//   tileTokenChoice: [elem, …] → its bonus tile token may be any of these (the cast's elem, else my higher stat)
//   defenceToken: n → a defence token of n tenths of HP on the caster's tile (adds up; cuts a hit by round(Σ/10))
//   everyLock: n → ∀: each recipient also loses n actions
//   squeeze: n → the target is squeezed with the first other enemy within n of it (links kind squeeze); everySqueeze: n → ∀ everyone within n
//   buildingSwap → the buildings of my tile and the target's tile switch (relocation kind 'bswap'); everyBuildingSwap: n → ∀ with cast.bswap
//   tokenRetryKeeps    → a failed token roll keeps the lock + tokens bought; the retry emission buys the owed ones

// EFFECT_RULES_JS — the hand-written flags of the JS reference engine (resolveEffectJs). The game reads EFFECT_RULES =
// the definitions' `flags`; tools/effect-engine-check.mjs holds the two equal.
export const EFFECT_RULES_JS = {
  // damage
  effect_fireball:      { damage: 'delta', scope: 'target', tileToken: { kind: 'fire', elem: 'elem_fire' } },
  effect_lightning:     { damage: 'delta', scope: 'target', lock: 1 },
  effect_sound_wave:    { damage: 'delta', scope: 'target', range: 5 },
  effect_super_force:   { damage: 'delta', scope: 'target', push: 1 },
  effect_throw:         { damage: 'delta', scope: 'target', throwTokens: true },   // 2026-12-07: damage + the target's best token onto my tile (∀ all)
  effect_metaphysics:   { damage: 'delta', scope: 'target', squeeze: 1, everySqueeze: 3 },   // 2026-12-06: the squeeze (links kind squeeze), peer.mjs    // no enemy adjacent: move a nearby feature / trap onto the chosen free tile
  effect_disruption:    { damage: 'delta', scope: 'target', tileTarget: true, surgery: 'split' },    // no enemy adjacent: move any visible trap (even under an enemy) onto the chosen free tile
  effect_awake:         { tileTarget: true, surgery: 'awake', permanent: true, channel: { stop: 'break' }, everyOutlastsChannel: true, permConsumeEvery: true },   // (the extra "until contact" stop is keyed on effect_awake in peer.mjs — the validator only bounds stop 'break') move me / an ally in contact / a building or wall within 2 — clicked tile or the most beneficial spot within 10 (game/awake.mjs → cast.awake); channel: a Harmony token each action until contact; ∀ = the permanent stays + the target's stat (peer.mjs)
  effect_balefire:      { damage: 'delta', scope: 'target', permanent: true, fixedPower: 6, draw: 5, completesWithoutTarget: true, permTurns: 1, bonusPlans: 9, bonusOneEmission: true },   // Balefire(6): +5 cards, every card an instant until the end of my next turn
  effect_poison:        { damage: 'delta', scope: 'target', trap: { trigger: 'targeted', mode: 'damage' }, everyInstant: true },   // + the card stays as a trap under me
  effect_space_bending: { damage: 'delta', scope: 'target', lock: 1, everyTeleportBuilding: true },           // 2026-12-07: no alt trap; ∀ a teleport building (peer.mjs)
  effect_turn_life:     { damage: 'delta', scope: 'target', healIfNoTarget: true, everyHealAllies: 1 },
  effect_earthquake:    { damage: 'delta', scope: 'all_enemies', naturalKind: 'turn_tick' },
  effect_harm:          { damage: 'pointbuy', scope: 'target', permanent: true, selfShieldTokens: ['elem_vitality'], channel: { stop: 'break' } },
  effect_mind_blast:    { damage: 'pointbuy', scope: 'target', selfDamageEqual: true, buildingSwap: true, everyBuildingSwap: 5 },   // 2026-12-06: the two tiles' buildings switch (∀: cast.bswap)
  effect_drain:         { damage: 'pointbuy', scope: 'target', healDealt: true },
  effect_meteor_shower: { damage: 'pointbuy', scope: 'everyone', range: 10, everyCastFrom: true },   // every unit within 10 hexes — me, allies, enemies
  effect_blizzard:      { damage: 'pointbuy', scope: 'all_enemies', zone: 'no_damage', ignoresZones: true, everyZone: { radius: 5, aura: 8 } },   // ∀: one zone of radius 5 (Aura holder: 8)   // its damage passes the no-damage zones (its own too)
  effect_ice_blast:     { damage: 'pointbuy', scope: 'target', selfTileTokens: ['elem_water'], tileTokenChoice: ['elem_water', 'elem_fire'], defenceToken: 6, everyLock: 1 },   // 2026-12-06
  effect_dark_matter:   { damage: 'pointbuy', scope: 'target', selfShieldTokens: ['elem_space', 'elem_fire'], everyGather: true },   // ∀ (2026-12-05): walls / buildings 5–10 away come within 5 (cast.gather)
  // stat tokens
  effect_aging:          { scope: 'target', statPenalty: ['elem_time', 'elem_souls'], everyFeatureTrap: 10 },   // ∀ (2026-12-05): a Library card trap on a building within 10   // nobody in reach → a random building / artefact on a free tile within 2
  effect_combustion:     { scope: 'target', statPenalty: ['elem_harmony'], permanent: true, channel: { stop: 'break' } },
  effect_mutate:         { scope: 'self_or_enemy', swapTokens: true, statBonusBest: true, everyCastFrom: true },   // on me: best for me; on an enemy: worst for them
  effect_nature_embrace: { scope: 'self', swapTokens: true, statBonusBest: true, everyCastFrom: true },
  effect_potion_brew:    { scope: 'self_or_ally', statBonus: ['elem_vitality'], everyCastFrom: true, statBonusBest: true, allyFirst: true },   // 2026-12-19: an ally in contact first; the stat with no bonus token (statBonusBest)
  effect_artifice:       { scope: 'self', statBonus: ['elem_earth'], tileTarget: true, altTileToken: true, statBonusBest: true },   // with a tile (mine / adjacent): an element bonus token there instead
  // locks
  effect_fossilization: { scope: 'target', lockRestOfTurn: true, selfTileTokens: ['elem_earth'], selfShieldTokens: ['elem_earth'], tileTokenChoice: ['elem_earth', 'elem_vitality'], tokenRetryKeeps: true },
  effect_oblivion:      { scope: 'target', lockRestOfTurn: true, lockNextTurn: true, permanent: true, permTurns: 1, lockWhileStanding: true, everyRange: 3 },  // the lock holds while the caster's permanent stands
  // permanents read as flags elsewhere
  effect_inner_fire:       { permanent: true },
  effect_summoning:        { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'library', label: 'Summoning' } },   // stat buy of Souls → a creature of mine (peer.mjs spawns it)
  effect_golems_earth:     { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'golem', label: 'Golems', need: 24 } },   // Souls, Harmony in turn → a golem (need 24)
  effect_golems_water:     { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'golem', label: 'Golems', need: 24 } },
  effect_golems_air:       { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'golem', label: 'Golems', need: 24 } },
  effect_elementals_air:   { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'elemental', label: 'Elementals', need: 30 } },   // Harmony, Concentration in turn → an elemental (need 30)
  effect_elementals_water: { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'elemental', label: 'Elementals', need: 30 } },
  effect_elementals_earth: { permanent: true, statBuy: true, fixedPower: 6, summon: { kind: 'elemental', label: 'Elementals', need: 30 } },
  effect_resurrect_death_ward: { permanent: true, statBuy: true, fixedPower: 6, resurrect: true, summon: { kind: 'resurrect', label: 'Resurrect' }, everyReviveRange: 10 },   // Vitality → raise the dead unit next to me / spawn an archived creature / Death Ward an ally
  effect_invisibility:     { permanent: true, hides: true, everyShareAllies: 2 },   // point-buy permanent: hidden from enemies until I Attack / Block / start a cast (standing breaks, F3)
  effect_emotions_bombard: { permanent: true, everyInstant: true },
  effect_aura:             { permanent: true, keepsCastOnDestroy: true, everyWidens: true },
  effect_haste:            { permanent: true, emptyAs: 'P', everyEmptyAs: 'M' },   // 2026-12-06: passive — my EP / EM fights as P (∀: M), peer.mjs
  // defence
  effect_shield:         { permanent: true },   // 2026-12-06: negates the next enemy cast on me (standing cast_in) while I emit nothing / Concentration
  effect_disable:        { permanent: true },   // sits on me; fires by itself when an enemy effect is about to hurt me (peer.mjs), ∀: bars everyone
  effect_the_void:       { voidThisAction: true, selfTileTokens: ['elem_concentration'], permanent: true, channel: { stop: 'break' }, everyInstant: true },
  effect_light_darkness: { zone: 'no_damage', selfTileTokens: ['elem_fire'], permanent: true, channel: { stop: 'break' }, everyGuard: true },   // ∀ 2026-12-06: casts itself on an Attack in contact (peer.mjs)
  // traps (Rule 2/4): the card waits under me; the owner holds the fired perm-traps (Sleep, Confusion) at fixed power 6
  effect_traps_mastery:  { permanent: true, trapAttach: true, fixedPower: 6, everyExtraTraps: 2 },
  effect_sleep:          { trap: { trigger: 'enter', mode: 'perm' }, fixedPower: 6 },       // afflicted enemy cannot cast while in contact with me
  effect_confusion:      { trap: { trigger: 'enter', mode: 'perm' }, fixedPower: 6, everyCastFrom: true },       // afflicted enemy can only Empty Posture
  // relocation
  effect_teleportation:  { teleportSelf: true, tileTarget: true, everyInstant: true, everyFacingTeleport: 50 },
  effect_banish:         { scope: 'target', banish: true },                       // beat the target's World (Space, Souls) → 20 hexes away
  // map surgery / meta permanents (user spec 2026-10-29)
  effect_creation:       { obstacle: true, tileTarget: true, naturalKind: 'ward', everyQuarry: true },  // three Earth obstacles (5 hp) in front of me; enemies may not pass; ∀: a Stone Quarry (peer.mjs)
  effect_delay_time:     { permanent: true },                                     // adjacent enemies lose their last action per holder (peer.mjs planning)
  effect_empower:        { permanent: true },                                     // spent to emit two elements of one cast in one action (peer.mjs planning)
  effect_spirit_link:    { permanent: true, spiritLink: true, naturalKind: 'link' },                   // an ally's stat is added to mine while it stands (∀: all four)
  effect_blessing_curse: { permanent: true, blessAttach: true },                  // the attached effect fires every action while this stands (an unbreakable channel)
  effect_phantom:        { permanent: true, phantom: true, everyStartPerm: 'effect_invisibility' },                      // a copy of me (stats + deck) fights for me; it falls at the first point of damage
  effect_possess_phylactery: { permanent: true, scope: 'self', possess: true, fixedPower: 6, everyPossessSummon: 2 },   // user 2026-11-17: play a creature from my archive (cast.possess) while it stands; empty archive → the Phylactery permanent (click: shatter the nearest enemy's best permanent)
  // scouting
  effect_vision:         { scope: 'target', vision: true },   // 2026-12-06: an enemy → its hand; nobody → a quest peek (peer.mjs visionQuest)     // a tile: reveal the map around it; an enemy: beat their World (Time) → see their hand
  effect_super_sense:    { permanent: true, sensesTraps: true, everySenseRange: 3 },                                     // see the traps around me; the permanent is spent to evade one point of damage (peer.mjs)
  // monster natural permanents (user rulings 2026-11-15, rule_monster_natural_permanents): never cast — a monster
  // starts with 2 copies of power 6 standing; what they do lives in peer.mjs hooks + game/natural-perms.mjs.
  effect_love:           { permanent: true, fixedPower: 6, naturalKind: 'spare_holder' },   // an enemy that came in contact cannot damage me until it visits its tower
  effect_awe:            { permanent: true, fixedPower: 6, naturalKind: 'spare_holder' },   // (same as Love)
  effect_fear:           { permanent: true, fixedPower: 6, naturalKind: 'no_damage' },   // … cannot damage anyone until it visits its tower
  effect_anger:          { permanent: true, fixedPower: 6, naturalKind: 'only_holder' },   // … in contact with me may only attack / damage me
  effect_domination:     { permanent: true, fixedPower: 6, naturalKind: 'lose_action' },   // an enemy in contact loses one action per turn
  effect_petrify:        { permanent: true, fixedPower: 6, naturalKind: 'stone' },   // an enemy in contact is locked for the rest of the turn
  effect_mists:          { permanent: true, fixedPower: 6, naturalKind: 'no_attack' },   // adjacent enemies cannot Attack
};

export function resolveEffectJs(ctx, cast) {
  const rule = EFFECT_RULES_JS[cast.effect_id];
  const out = { status: 'done', hits: [], tokens: [], statTokens: [], locks: [], zones: [], heals: [], permanents: [], moves: [], shieldElem: null, disableElem: null, voidFor: [], draw: 0, every: false, kept: null, summon: null, channels: [], traps: [], obstacles: [], links: [], pulls: [], relocations: [], peeks: [], possess: null, phantom: false, notes: [], rolls: [] };
  if (!rule) { out.status = 'fizzled'; out.notes.push('no rules for this effect'); return out; }
  const me = cast.actor;
  const myTile = ctx.tileOf(me);
  if (!myTile) { out.status = 'fizzled'; return out; }
  const elems = cast.elements || [];

  // Prohibitions first (Rule 8: applied finally as a replacement).
  const disabled = ctx.disabledElems(me);
  if (elems.some(el => disabled.has(el))) { out.status = 'blocked'; out.notes.push('element disabled'); return out; }
  for (const id of ctx.peers()) {
    if (id !== me && ctx.enemyOf(me, id) && ctx.hasPerm(id, 'effect_emotions_bombard') && ctx.dist(me, id) <= 1) {
      out.status = 'blocked'; out.notes.push('emotions bombard in contact'); return out;
    }
  }

  const seed = (tag) => `${cast.salt || ''}:${cast.effect_id}:${ctx.actionIndex}:${tag}`;
  // One point-buy per request; any failed roll turns the whole cast into a retry.
  let failed = false;
  const buyPB = (stat, tag) => {
    const pb = pointBuy(stat, seed(tag), ctx.sha);
    out.rolls.push({ elem: tag, dice: [...pb.dice], stat, ok: !pb.fail });
    if (pb.fail) { failed = true; out.notes.push(`point-buy ${tag} failed [${pb.dice.join(',')}] > ${stat}`); }
    return pb;
  };
  const buy = (stat, tag) => buyPB(stat, tag).value;
  const lockN = (rule.lock || 0) * (cast.every ? 2 : 1);
  // Token retry (flag tokenRetryKeeps, user ruling 2026-11-18 "do retry, not lock"): the retry emission of a cast whose
  // lock already landed (cast.kept = the token slots) only buys the owed token — it locks nobody again.
  const tokKept = !!rule.tokenRetryKeeps && Array.isArray(cast.kept) && cast.kept.length ? cast.kept : null;
  const lock = (defId) => {
    if (tokKept) return;
    if (rule.lock) out.locks.push({ on: defId, n: lockN, by: me, effect_id: cast.effect_id });
    if (rule.lockRestOfTurn) out.locks.push({ on: defId, restOfTurn: true, nextTurn: !!rule.lockNextTurn, by: me, effect_id: cast.effect_id });
    if (cast.every && rule.everyLock) out.locks.push({ on: defId, n: rule.everyLock, by: me, effect_id: cast.effect_id });   // Ice Blast ∀ (2026-12-06)
  };
  const myStat = (el) => ctx.statFor(me, el);
  const emptied = (status) => ({ ...out, status, hits: [], tokens: [], statTokens: [], locks: [], zones: [], heals: [], permanents: [], moves: [], shieldElem: null, disableElem: null, voidFor: [], draw: 0, summon: null, channels: [], traps: [], obstacles: [], links: [], pulls: [], relocations: [], peeks: [], possess: null, phantom: false });

  // Point-buy damage: buy the element being emitted right now, bank the die.
  const of = cast.of ?? elems.length;
  const step = Math.min(cast.step ?? of, Math.max(1, of));
  const complete = cast.is_instant || step >= of;
  if (rule.damage === 'pointbuy') {
    const kept = Array.isArray(cast.kept) && cast.kept.length === elems.length ? [...cast.kept] : elems.map(() => null);
    // Emission i buys element i; a doubled (∀) cast has one more emission than elements — it re-buys nothing.
    const idx = Math.min(step, elems.length) - 1;
    // Elements up to this one are bought (an earlier emission may have been
    // shared with the cast this one chained onto, so catch up on it here).
    for (let i = 0; i <= idx; i++) {
      if (kept[i] != null) continue;
      const pb = pointBuy(myStat(elems[i]), seed(`${elems[i]}#${i}`), ctx.sha);
      out.rolls.push({ elem: elems[i], dice: [...pb.dice], stat: myStat(elems[i]), ok: !pb.fail });
      if (pb.fail) { out.notes.push(`point-buy ${elems[i]} failed [${pb.dice.join(',')}] > ${myStat(elems[i])} — re-emit it`); out.kept = kept; return emptied('retry'); }
      kept[i] = pb.value;
    }
    out.kept = kept;
    if (!complete) return emptied('casting');
  }
  // ∀ "becomes a permanent with this ability" (2026-12-06, flags.everyCastFrom; Confusion has its own trap branch):
  // nothing else happens now — the holder casts the effect from the permanent (peer.mjs permCast).
  if (cast.every && rule.everyCastFrom && !rule.trap && !cast._channel_tick) {
    out.notes.push('∀ it stands as a permanent — cast it from there');
    out.permanents.push({ on: me, id: cast.effect_id });
    return out;
  }

  // Targets. Aura (Rule: every effect you cast becomes mass) widens a single target.
  const aura = ctx.hasPerm(me, 'effect_aura');
  const range = (cast.every && rule.everyRange) || rule.range || 1;   // everyRange: Oblivion ∀ reaches 3 (2026-12-06)
  const alive = (id) => ctx.lifeOf(id) > 0;
  const declared = cast.target?.kind === 'character' ? cast.target.ref : null;
  // Invisibility (user ruling 2026-11-14): an invisible unit is hidden from its ENEMIES only (allies still
  // see it); another invisible unit sees it (paper text). ctx.invisible(id) is already "invisible this action"
  // (peer.mjs: holds the permanent and its reveal does not break it).
  const visible = (id) => !(ctx.invisible(id) && ctx.enemyOf(me, id)) || ctx.invisible(me);
  const enemiesWithin = (d) => ctx.peers().filter(id => id !== me && alive(id) && visible(id) && ctx.enemyOf(me, id) && ctx.dist(me, id) <= d).sort();
  const deltaSum = (defId) => elems.reduce((s, el) => s + (ctx.shieldedAgainst(defId, el) ? 0 : Math.max(0, myStat(el) - ctx.statFor(defId, el))), 0);
  let recipients = [];
  switch (rule.scope) {
    case 'target': {
      if (aura) { recipients = enemiesWithin(range); break; }
      if (declared && declared !== me && alive(declared) && visible(declared) && ctx.dist(me, declared) <= range) { recipients = [declared]; break; }
      // Rule 15 pc override: the enemy my cast hurts the most (stat gap as the
      // yardstick, for point-buys too), lowest life next.
      recipients = enemiesWithin(range)
        .sort((a, b) => (rule.damage ? deltaSum(b) - deltaSum(a) : 0) || ctx.lifeOf(a) - ctx.lifeOf(b) || a.localeCompare(b))
        .slice(0, 1);
      break;
    }
    case 'all_enemies': recipients = enemiesWithin(1); break;
    case 'all_adjacent': recipients = ctx.peers().filter(id => id !== me && alive(id) && visible(id) && ctx.dist(me, id) <= 1).sort(); break;
    case 'all_seen': recipients = ctx.peers().filter(id => id !== me && alive(id) && visible(id)).sort(); break;
    // Untargeted area (Meteor Shower): nobody is aimed at, so invisible units are hit too (ruling 2026-11-14).
    case 'everyone': recipients = ctx.peers().filter(id => alive(id) && ctx.dist(me, id) <= range).sort(); break;
    case 'self_or_ally': recipients = [declared && declared !== me && alive(declared) && !ctx.enemyOf(me, declared) && ctx.dist(me, declared) <= 1 ? declared : me]; break;
    case 'self_or_enemy': recipients = [declared && declared !== me && alive(declared) && visible(declared) && ctx.enemyOf(me, declared) && ctx.dist(me, declared) <= 1 ? declared : me]; break;
    case 'self': recipients = [me]; break;
    default: recipients = [];
  }
  // allyFirst (Potion Brew, user 2026-12-19: "If there is an ally around brew to the ally at first priority"): no valid
  // ally clicked → the ally in contact with the fewest stats holding a bonus token (tie: the most hurt, then id); none → me.
  if (rule.allyFirst && !aura && !cast.aura && recipients[0] === me) {
    const covered = (id) => new Set((ctx.statTokensOf ? [...ctx.statTokensOf(id)] : []).filter(t => t.value > 0).map(t => t.stat)).size;
    const allies = ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= 1)
      .sort((a, b) => covered(a) - covered(b) || ctx.lifeOf(a) - ctx.lifeOf(b) || a.localeCompare(b));
    if (allies.length) { recipients = [allies[0]]; out.notes.push(`potion brew: for the ally in contact ${allies[0]} (an ally first)`); }
  }
  if (aura && (rule.scope === 'self' || rule.scope === 'self_or_ally')) {
    recipients = [...new Set([...recipients, ...ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= 1)])].sort();
  }
  // Aura ∀ (Rule 23; 2026-12-05: 3 hexes): this cast reaches everyone it could concern within 3 hexes — the enemies for a
  // harmful cast, me and my allies for a buff.
  if (cast.aura) {
    if (['target', 'all_enemies', 'all_adjacent', 'all_seen', 'self_or_enemy'].includes(rule.scope)) recipients = enemiesWithin(3);
    else if (rule.scope === 'self' || rule.scope === 'self_or_ally') recipients = ctx.peers().filter(id => alive(id) && (id === me || (visible(id) && !ctx.enemyOf(me, id))) && ctx.dist(me, id) <= 3).sort();
  }

  // Stat buy (Summoning): every emission banks my stat for the element (Souls →
  // World); the cast is paid once the bank covers the creature's stat sum
  // (cast.summon.need). No dice, so nothing fails — it only takes longer.
  if (rule.statBuy) {
    const sm = cast.summon || {};
    // Resurrect with nothing to aim at (no dead unit, no archived creature, no ally) does nothing.
    if (rule.resurrect && !sm.revive && !sm.creature_id && !sm.ward) { out.status = 'fizzled'; out.notes.push('nothing to raise or ward'); return out; }
    const need = Math.max(sm.ward ? 0 : 1, Number(sm.need) || 0);
    const kept = Array.isArray(cast.kept) ? [...cast.kept] : [];
    // Emission k banks my stat for the card's k-th element (round-robin: Souls, Harmony, Souls, …).
    while (kept.length < step) kept.push(myStat(elems[kept.length % Math.max(1, elems.length)]));
    out.kept = kept;
    const bank = kept.reduce((a, v) => a + (v || 0), 0);
    out.notes.push(`stat buy ${bank}/${need}`);
    if (bank < need) return emptied('casting');
    // ∀: the creature in view becomes mine — it has to still be there.
    if (sm.bind && !(alive(sm.bind) && visible(sm.bind) && ctx.dist(me, sm.bind) <= 10)) { out.status = 'fizzled'; out.notes.push('the creature is gone'); return out; }
    // Resurrect: the dead unit must still lie next to me; a Death Ward needs its ally alive next to me.
    if (sm.revive) {
      const life = ctx.lifeOf(sm.revive), d = ctx.dist(me, sm.revive);   // ∀ Resurrect reaches 10 (2026-12-06)
      if (!(life <= 0 && d <= (cast.every ? 10 : 1))) { out.status = 'fizzled'; out.notes.push(`nothing to raise here (${sm.revive} life ${life}, ${d} away)`); return out; }
      out.notes.push(`raise ${sm.revive} (life ${life}, ${d} away)`);
    }
    if (sm.ward && !(alive(sm.ward) && !ctx.enemyOf(me, sm.ward) && ctx.dist(me, sm.ward) <= 1)) { out.status = 'fizzled'; out.notes.push('no ally to ward'); return out; }
    out.summon = { owner: me, creature_id: sm.creature_id || null, name: sm.name || null, need, bind: sm.bind || null, archive_card_id: sm.archive_card_id || null, revive: sm.revive || null, is_player: !!sm.is_player, ward: sm.ward || null };
  }

  // Force Pull (Throw, user spec 2026-10-29): a bonus tile token on an adjacent tile that is not
  // under an ally is stolen instead of dealing damage — the one whose element I am strongest in;
  // my point-buy die for that element must reach the token's value (destroy rules, but it moves to my tile).
  if (rule.pullToken && ctx.tileTokensAt) {
    const allyTiles = ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id)).map(id => ctx.tileOf(id)).filter(Boolean);
    const cands = ctx.neighbours(myTile.q, myTile.r)
      .filter(t => !allyTiles.some(a => a.q === t.q && a.r === t.r))
      .flatMap(t => ctx.tileTokensAt(t.q, t.r).filter(tk => tk.kind === 'bonus' && tk.owner !== me))
      .sort((a, b) => myStat(b.elem) - myStat(a.elem) || String(a.id).localeCompare(String(b.id)));
    if (cands.length) {
      const tk = cands[0];
      const pb = buyPB(myStat(tk.elem), `pull:${tk.id}`);
      if (!pb.fail) {
        if (pb.value >= tk.value) { out.pulls.push({ by: me, token_id: tk.id, owner: tk.owner, elem: tk.elem, value: tk.value, item: tk.item || null, q: myTile.q, r: myTile.r }); out.notes.push(`pulled ${tk.item || tk.elem} (${tk.value}) with a ${pb.value}`); }
        else out.notes.push(`pull failed: die ${pb.value} < token ${tk.value}`);
        recipients = [];   // the Pull replaces the Smash
      }
    }
  }
  // Artifice alt (user spec 2026-10-29): a tile (mine or adjacent) was chosen → an element bonus token
  // there (cast.elem from the stat click, else a random element), bought with my stat; no holding token.
  let artificeTile = null;
  if (rule.altTileToken && cast.target?.kind === 'tile') {
    const t = cast.target.ref;
    const hd = Math.max(Math.abs(myTile.q - t.q), Math.abs(myTile.r - t.r), Math.abs((myTile.q + myTile.r) - (t.q + t.r)));
    if (hd <= 1) {
      const el = ALL_ELEMS.includes(cast.elem) ? cast.elem : ALL_ELEMS[parseInt(ctx.sha(seed('artifice')).slice(0, 8), 16) % ALL_ELEMS.length];
      const v = buy(myStat(el), `artifice:${el}`);
      if (v > 0) out.tokens.push({ kind: 'bonus', elem: el, value: v, q: t.q, r: t.r });
      artificeTile = t; recipients = [];
    }
  }
  // Map surgery (user spec 2026-10-29). Everything on a tile = the unit standing there (out.moves),
  // the bonus tokens / features (relocations kind 'token'), the traps ('trap') and obstacles ('obstacle');
  // each relocation is applied by the thing's owner, so every peer derives the same map.
  let surgeryDone = false;
  // Awake (user request 2026-11-17): the resolver's plan (game/awake.mjs → cast.awake, built on every peer from the
  // same view) says what moves where — a unit (me / an ally in contact) or a building near me. 'none' = nothing can.
  // Awake channel (user ruling 2026-11-18, paper "Channel: draw a Harmony token every action until contact"): each tick
  // (every action after the cast while the channel stands — peer.mjs breaks it on A/B/M/EM, another element, or
  // contact with an enemy) puts a Harmony bonus token on my tile, bought with my Will; a failed roll = no token
  // this action (the channel goes on). A tick moves nothing.
  const awakeTick = rule.surgery === 'awake' && !!cast._channel_tick;
  if (awakeTick) {
    const st = myStat('elem_harmony'), pb = pointBuy(st, seed('awake:elem_harmony'), ctx.sha);
    out.rolls.push({ elem: 'awake:elem_harmony', dice: [...pb.dice], stat: st, ok: !pb.fail });
    if (!pb.fail && pb.value > 0) out.tokens.push({ kind: 'bonus', elem: 'elem_harmony', value: pb.value, q: myTile.q, r: myTile.r });
    out.notes.push(pb.fail ? 'awake channel: the Harmony roll failed' : `awake channel: Harmony token ${pb.value}`);
    surgeryDone = true;
  }
  const awakePlanned = !awakeTick && rule.surgery === 'awake' && typeof cast.awake?.kind === 'string';
  if (awakePlanned) {
    const p = cast.awake;
    if (p.kind === 'unit' && p.who) {
      out.moves.push({ who: p.who, q: p.q, r: p.r, reason: 'awakened' });
      out.notes.push(`awake moves ${p.who} to (${p.q},${p.r}) [${p.how}, gain ${p.gain}]`);
      surgeryDone = true;
    } else if (p.kind === 'building' && p.from) {
      out.relocations.push({ kind: 'building', owner: 'world', id: `bld:${p.from.q},${p.from.r}`, label: p.label, by: me, from: { q: p.from.q, r: p.from.r }, q: p.q, r: p.r });
      out.notes.push(`awake moves the ${p.label} (${p.from.q},${p.from.r}) to (${p.q},${p.r}) [${p.how}, gain ${p.gain}]`);
      surgeryDone = true;
    } else if (p.kind === 'wall' && p.reloc && p.from) {
      // A wall token (Creation / building-wall obstacle: kind 'obstacle', applied by its owner) or a labyrinth wall
      // (kind 'wall', world edits by me) — awake.mjs builds the relocation itself.
      out.relocations.push({ ...p.reloc });
      out.notes.push(`awake moves the ${p.label} (${p.from.q},${p.from.r}) to (${p.q},${p.r}) [${p.how}, gain ${p.gain}]`);
      surgeryDone = true;
    } else { out.status = 'fizzled'; out.notes.push(`awake: ${p.why || 'nothing can move'}`); }
  }
  if (rule.surgery && !awakePlanned && !awakeTick && cast.target?.kind === 'tile' && ctx.tileTokensAt && ctx.trapsAt) {
    const hd = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs((a.q + a.r) - (b.q + b.r)));
    const dest = cast.target.ref;
    const unitAt = (q, r) => ctx.peers().find(id => alive(id) && (t => t && t.q === q && t.r === r)(ctx.tileOf(id))) || null;
    const thingsAt = (q, r) => [
      ...ctx.tileTokensAt(q, r).filter(t => t.kind === 'bonus').map(t => ({ kind: 'token', owner: t.owner, id: t.id, label: t.item || t.elem, by: me })),
      ...ctx.trapsAt(q, r).map(t => ({ kind: 'trap', owner: t.owner, id: t.id, label: t.effect_id, by: me })),
      ...(ctx.obstacleAt && ctx.obstacleAt(q, r) ? [{ kind: 'obstacle', owner: ctx.obstacleAt(q, r).owner, id: ctx.obstacleAt(q, r).id, label: 'obstacle', by: me }] : []),
    ];
    const enemyAdjacent = enemiesWithin(1).length > 0;
    const destFree = ctx.isFree(dest.q, dest.r) && !thingsAt(dest.q, dest.r).length;
    if (rule.surgery === 'switch') {
      // Mind Blast: swap my tile with the chosen one — units, tokens, traps, obstacles.
      if (hd(myTile, dest) >= 1 && hd(myTile, dest) <= 10) {
        const other = unitAt(dest.q, dest.r);
        out.moves.push({ who: me, q: dest.q, r: dest.r, reason: 'switched' });
        if (other) out.moves.push({ who: other, q: myTile.q, r: myTile.r, reason: 'switched' });
        for (const th of thingsAt(myTile.q, myTile.r)) out.relocations.push({ ...th, q: dest.q, r: dest.r });
        for (const th of thingsAt(dest.q, dest.r)) out.relocations.push({ ...th, q: myTile.q, r: myTile.r });
        out.notes.push(`switch (${myTile.q},${myTile.r}) ⇄ (${dest.q},${dest.r})${other ? ` with ${other}` : ''}`);
        surgeryDone = true; recipients = [];
      } else out.notes.push('tile to switch must be 1–10 hexes away');
    } else if (rule.surgery === 'awake') {
      // Awake: the chosen free tile within 3 (user 2026-12-01, was 10) receives an adjacent ally, else me (the paper's trap /
      // wall option is reached only when neither exists — never, since I am always here).
      if (hd(myTile, dest) > 3) { out.status = 'fizzled'; out.notes.push('no free tile within 3 chosen'); }
      else if (!destFree || hd(myTile, dest) > 10) { out.status = 'fizzled'; out.notes.push('no free tile within 10 chosen'); }
      else {
        const ally = ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= 1).sort()[0];
        out.moves.push({ who: ally || me, q: dest.q, r: dest.r, reason: 'awakened' });
        out.notes.push(`awake moves ${ally || 'me'} to (${dest.q},${dest.r})`);
        surgeryDone = true;
      }
    } else if (!enemyAdjacent) {
      // Metaphysics (unite): a feature / trap next to me goes onto the chosen free tile.
      // Disruption (split): any trap in view (10) — even under an enemy — goes onto the chosen free tile.
      if (!destFree || hd(myTile, dest) > 10) { out.status = 'fizzled'; out.notes.push('no free tile within 10 chosen'); }
      else {
        let pool = [];
        if (rule.surgery === 'unite') pool = ctx.neighbours(myTile.q, myTile.r).flatMap(t => thingsAt(t.q, t.r).filter(th => th.kind !== 'obstacle'));
        else for (const t of ctx.freeTilesWithin ? [...ctx.freeTilesWithin(myTile.q, myTile.r, 10), ...ctx.peers().map(id => ctx.tileOf(id)).filter(Boolean)] : []) pool.push(...ctx.trapsAt(t.q, t.r).map(x => ({ kind: 'trap', owner: x.owner, id: x.id, label: x.effect_id })));
        pool = pool.filter((th, i, arr) => arr.findIndex(o => o.kind === th.kind && o.id === th.id) === i).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const pick = pool[0];
        if (!pick) { out.status = 'fizzled'; out.notes.push(rule.surgery === 'unite' ? 'nothing nearby to move' : 'no trap in view to move'); }
        else { out.relocations.push({ ...pick, q: dest.q, r: dest.r }); out.notes.push(`${pick.label} moved to (${dest.q},${dest.r})`); surgeryDone = true; recipients = []; }
      }
    }
  }
  if (rule.surgery === 'awake' && !surgeryDone && out.status === 'done') { out.status = 'fizzled'; out.notes.push('awake needs a free tile within 3'); }
  // Damage legs (raw sums; the resolver applies Force Shield / tokens / rounding).
  // Dark Matter ∀ (2026-12-05): the resolver's gather list (game/awake.mjs gatherPlan → cast.gather), relocated as is.
  const gathered = !!(cast.every && rule.everyGather && Array.isArray(cast.gather) && cast.gather.length);
  if (gathered) {
    for (const g of cast.gather) out.relocations.push(g);
    out.notes.push(`∀ dark matter gathers ${cast.gather.length} walls / buildings within 5`);
  }
  // Mind Blast (2026-12-06, flags.buildingSwap): the buildings of my tile and the target's switch (peer.mjs buildingSwap);
  // ∀ my building switches with the most beneficial one within N (the resolver's pick, cast.bswap; none → the plain switch).
  // Metaphysics (2026-12-06, flags.squeeze): the target is squeezed with the first other enemy within N of it (∀: every
  // other unit within everySqueeze) — the damage it takes is done to them as well until the end of the turn (peer.mjs).
  if (rule.squeeze && recipients.length && out.status === 'done') {
    const d0 = recipients[0];
    const near = (rad) => [...ctx.peers()].filter(id => id !== me && id !== d0 && ctx.lifeOf(id) > 0 && ctx.dist(d0, id) <= rad);
    const w = cast.every && rule.everySqueeze ? near(rule.everySqueeze).sort() : near(rule.squeeze).filter(id => ctx.enemyOf(me, id)).sort().slice(0, 1);
    for (const x of w) out.links.push({ kind: 'squeeze', on: d0, with: x, by: me });
    if (w.length) out.notes.push(`squeeze: ${w.length} unit(s) take the damage ${d0} takes until the end of the turn`);
  }
  const bswapped = !!(cast.every && rule.everyBuildingSwap && cast.bswap);
  if (bswapped) {
    out.relocations.push({ kind: 'bswap', owner: 'world', by: me, a: { q: myTile.q, r: myTile.r }, b: { q: cast.bswap.q, r: cast.bswap.r }, via: 'mind_blast_every' });
    out.notes.push(`∀ mind blast switches my building with the ${cast.bswap.label} at (${cast.bswap.q},${cast.bswap.r})`);
  } else if (rule.buildingSwap && recipients.length && out.status === 'done') {
    const t = ctx.tileOf(recipients[0]);
    if (t) out.relocations.push({ kind: 'bswap', owner: 'world', by: me, a: { q: myTile.q, r: myTile.r }, b: { q: t.q, r: t.r }, via: 'mind_blast' });
  }
  if (rule.damage && !surgeryDone && !out.pulls.length && !(rule.pullToken && out.notes.some(n => n.startsWith('pull failed')))) {
    const healAlly = rule.healIfNoTarget && declared && declared !== me && alive(declared) && !ctx.enemyOf(me, declared) && ctx.dist(me, declared) <= 1 ? declared : null;
    if (healAlly) recipients = [];
    if (!recipients.length && rule.healIfNoTarget) {
      // Alt: restore life = my Vitality (÷10, capped by the peer at max life) on the ally I pointed at, else on me.
      const amount = roundHalfUp10(ctx.baseStat(me, 'vitality'));
      if (cast.every && rule.everyHealAllies) {   // ∀ (2026-12-07): me and every ally within N
        out.heals.push({ on: me, amount });
        for (const a of ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= rule.everyHealAllies).sort((x, y) => x.localeCompare(y))) out.heals.push({ on: a, amount });
      } else out.heals.push({ on: healAlly || me, amount });
    } else if (!recipients.length && rule.altTrap) {
      // Space Bending alt (user ruling 2026-10-30): a RANDOM card out of the Dimension Library becomes a
      // trap on a random free tile within 10 hexes — nothing leaves my hand; whoever springs it gets the
      // card in their discard pile (`library: true`). Without a library (tests) the attached card serves.
      const free = (ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, 10) : []).filter(t => !(t.q === myTile.q && t.r === myTile.r));
      const lib = ctx.library ? ctx.library() : [];
      const card = lib.length ? lib[parseInt(ctx.sha(seed('altcard')).slice(0, 8), 16) % lib.length] : (cast.attach?.elements?.length ? { effect_id: cast.attach.effect_id, elements: cast.attach.elements, card_id: cast.attach.card_id || null } : null);
      if (!free.length) { out.status = 'fizzled'; out.notes.push('no free tile within 10'); }
      else if (!card) { out.status = 'fizzled'; out.notes.push('no card to lay'); }
      else {
        const pick = free[parseInt(ctx.sha(seed('alttrap')).slice(0, 8), 16) % free.length];
        out.traps.push({ by: me, q: pick.q, r: pick.r, effect_id: card.effect_id, elements: [...card.elements], card_id: card.card_id || null, library: !card.card_id, power: TRAP_POWER, trigger: 'enter', mode: 'damage', holder: null });
        out.notes.push(`trap ${card.effect_id} laid at (${pick.q},${pick.r})`);
      }
    } else if (!recipients.length && !rule.trap && !rule.completesWithoutTarget && !gathered && !bswapped) {
      out.status = 'fizzled'; out.notes.push('nobody in reach');
    } else if (!recipients.length) out.notes.push(rule.trap ? 'nobody in reach — the trap is set' : 'nobody in reach — the cast still completes');
    for (const defId of recipients) {
      let main = 0;
      if (rule.damage === 'delta') main = deltaSum(defId);
      else for (let i = 0; i < elems.length; i++) main += ctx.shieldedAgainst(defId, elems[i]) ? 0 : (out.kept[i] || 0);
      // Elementalist (passive class, once per turn): an extra point-buy die rides on the completing emission as
      // damage, added to the Σ before rounding — also when the cast's own Σ is 0 (user ruling 2026-11-12).
      if (cast.boost > 0) main += cast.boost;
      const legs = [{ kind: 'main', sum: main }];
      if (rule.tileToken) {
        const v = buy(myStat(rule.tileToken.elem), `token:${defId}`);
        legs.push({ kind: 'token', sum: v });
        const t = ctx.tileOf(defId);
        if (t) out.tokens.push({ kind: rule.tileToken.kind, elem: rule.tileToken.elem, value: v, q: t.q, r: t.r, consumed: true });
      }
      out.hits.push({ victim: defId, legs, healDealt: !!rule.healDealt, selfDamageEqual: !!rule.selfDamageEqual });
      lock(defId);
      if (rule.push) {
        const t = ctx.tileOf(defId);
        if (t) {
          const dq = t.q - myTile.q, dr = t.r - myTile.r;
          const away = { q: t.q + dq, r: t.r + dr };
          if (ctx.isFree(away.q, away.r)) out.moves.push({ who: defId, q: away.q, r: away.r, reason: 'pushed' });
        }
      }
    }
  } else {
    if (rule.lock || rule.lockRestOfTurn) {
      if (!recipients.length && !tokKept) { out.status = 'fizzled'; out.notes.push('nobody in reach'); }
      for (const defId of recipients) lock(defId);
    }
  }
  if (rule.statPenalty) {
    // Aging ∀ (2026-12-05): a random Library card becomes an enter trap on a building (a world feature) within N.
    let ftLaid = false;
    if (cast.every && rule.everyFeatureTrap) {
      const d = rule.everyFeatureTrap;
      const free = (ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, d) : []).filter(t => !(t.q === myTile.q && t.r === myTile.r) && (ctx.tileTokensAt ? ctx.tileTokensAt(t.q, t.r) : []).some(tk => tk.item));
      const lib = ctx.library ? ctx.library() : [];
      if (!free.length) out.notes.push(`∀: no building within ${d} for a trap`);
      else if (!lib.length) out.notes.push('∀: no library card for a trap');
      else {
        const card = lib[parseInt(ctx.sha(seed('ftcard')).slice(0, 8), 16) % lib.length];
        const pick = free[parseInt(ctx.sha(seed('fttile')).slice(0, 8), 16) % free.length];
        out.traps.push({ by: me, q: pick.q, r: pick.r, effect_id: card.effect_id, elements: [...card.elements], card_id: null, library: true, power: TRAP_POWER, trigger: 'enter', mode: 'damage', holder: null });
        ftLaid = true;
        out.notes.push(`∀ trap ${card.effect_id} laid on a building at (${pick.q},${pick.r})`);
      }
    }
    if (!recipients.length && rule.altFeature) {
      // Ageing alt (user spec 2026-10-29): nobody in reach → a random building / artefact on a free tile within 2.
      const free = (ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, 2) : []).filter(t => !ctx.tileTokensAt || !ctx.tileTokensAt(t.q, t.r).some(tk => tk.item));
      if (!free.length) { out.status = 'fizzled'; out.notes.push('no free tile for a feature'); }
      else {
        const h = ctx.sha(seed('feature'));
        const t = free[parseInt(h.slice(0, 8), 16) % free.length];
        const f = FEATURES[parseInt(h.slice(8, 16), 16) % FEATURES.length];
        out.tokens.push({ kind: 'bonus', elem: f.elem, value: f.value, q: t.q, r: t.r, item: f.item });
        out.notes.push(`${f.item} rises at (${t.q},${t.r})`);
      }
    } else if (!recipients.length && !ftLaid) { out.status = 'fizzled'; out.notes.push('nobody in reach'); }
    for (const defId of recipients) for (const el of rule.statPenalty) {
      const v = buy(myStat(el), `pen:${el}:${defId}`);
      if (v > 0) out.statTokens.push({ on: defId, stat: ctx.elemStat(el), elem: el, value: -v, effect_id: cast.effect_id });
    }
  }
  if (rule.statBonus && !artificeTile) for (const who of recipients) for (const el of rule.statBonus) {
    const v = buy(myStat(el), `bonus:${el}:${who}`);
    if (v > 0) out.statTokens.push({ on: who, stat: ctx.elemStat(el), elem: el, value: v, effect_id: cast.effect_id });
  }
  // Mutate: one point-buy, two tokens. On myself (or an ally) the big die lifts
  // the SMALLEST stat and the small die dents the BIGGEST (ties: vitality is the
  // smallest, matter the biggest — 10/10/10/10 → +6 Vitality, −2 Matter); on an
  // enemy it is mirrored — big penalty on their biggest, small bonus on their smallest.
  if (rule.swapTokens) for (const who of recipients) {
    const order = ['vitality', 'world', 'will', 'matter'];
    const stats = order.map((k, i) => [k, ctx.baseStat(who, k), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]);
    const [low, high] = [stats[0], stats[stats.length - 1]];
    const pb = buyPB(myStat(elems[0]), `swap:${who}`);
    const big = pb.value, small = pb.fail ? 0 : Math.min(...pb.dice);
    if (big > 0) {
      const hostile = who !== me && ctx.enemyOf(me, who);
      if (hostile) {
        out.statTokens.push({ on: who, stat: high[0], elem: elems[0], value: -big, effect_id: cast.effect_id });
        if (small > 0) out.statTokens.push({ on: who, stat: low[0], elem: elems[0], value: small, effect_id: cast.effect_id });
      } else {
        out.statTokens.push({ on: who, stat: low[0], elem: elems[0], value: big, effect_id: cast.effect_id });
        if (small > 0) out.statTokens.push({ on: who, stat: high[0], elem: elems[0], value: -small, effect_id: cast.effect_id });
      }
    }
  }
  // tokenRetryKeeps: a failed token roll does not cancel the cast — the lock and the tokens bought land, the
  // missing token re-emits next action (out.kept = per token slot: value placed | null still owed).
  const keepTok = !!rule.tokenRetryKeeps && out.status === 'done';
  const slots = [...(rule.selfTileTokens || []).map(el => ['bonus', el]), ...(rule.selfShieldTokens || []).map(el => ['shield', el])];
  const newKept = [];
  let tokFailed = false;
  slots.forEach(([kind, el0], s) => {
    const el = kind === 'bonus' ? pickTileTokenElem(rule.tileTokenChoice, cast, el0, myStat) : el0;
    const tag = `${kind === 'bonus' ? 'tile' : 'shield'}:${el}`;
    if (keepTok) {
      if (tokKept && tokKept[s] != null) { newKept.push(tokKept[s]); return; }
      const pb = pointBuy(myStat(el), seed(tag), ctx.sha);
      out.rolls.push({ elem: tag, dice: [...pb.dice], stat: myStat(el), ok: !pb.fail });
      if (pb.fail) { tokFailed = true; newKept.push(null); out.notes.push(`point-buy ${tag} failed [${pb.dice.join(',')}] > ${myStat(el)} — that token re-emits next action`); return; }
      newKept.push(pb.value);
      if (pb.value > 0) out.tokens.push({ kind, elem: el, value: pb.value, q: myTile.q, r: myTile.r });
      return;
    }
    const v = buy(myStat(el), tag);
    if (v > 0) out.tokens.push({ kind, elem: el, value: v, q: myTile.q, r: myTile.r });
  });
  if (keepTok && tokFailed) out.kept = newKept;
  // defenceToken (Ice Blast 2026-12-06): a defence token worth N tenths of HP on my tile (cumulative, peer.mjs defenceCut).
  if (rule.defenceToken) out.tokens.push({ kind: 'defence', elem: 'elem_water', value: rule.defenceToken, q: myTile.q, r: myTile.r });
  if (rule.zone === 'no_damage' && cast.every && rule.everyZone) out.zones.push({ q: myTile.q, r: myTile.r, rad: aura ? rule.everyZone.aura : rule.everyZone.radius });   // Blizzard ∀ (2026-12-05)
  else if (rule.zone === 'no_damage') {
    out.zones.push({ q: myTile.q, r: myTile.r });
    for (const n of ctx.neighbours(myTile.q, myTile.r)) out.zones.push({ q: n.q, r: n.r });
  }
  if (rule.voidThisAction) out.voidFor.push(me);
  if (rule.shieldElem) {
    // The element that would hurt me most this round; else the one I am weakest in.
    out.shieldElem = { on: me, elem: ctx.threatElem ? ctx.threatElem(me) : elems[0] };
    if (cast.every) out.permanents.push({ on: me, id: cast.effect_id });   // Rule 23 ∀: a permanent shield
  }
  if (rule.disableElem) {
    // (kept for rules that bar an element at cast time; Disable itself fires on the peer side)
    const tgt = recipients[0];
    const elem = tgt && ctx.castElemOf ? (ctx.castElemOf(tgt) || elems[0]) : elems[0];
    if (cast.every) out.disableElem = { on: '*', elem };
    else if (!tgt) { out.status = 'fizzled'; out.notes.push('nobody in reach'); }
    else out.disableElem = { on: tgt, elem };
  }
  if (rule.teleportSelf && cast.every && rule.everyFacingTeleport) {
    // ∀ (user 2026-12-07): 50 hexes along my facing — the free walkable hex nearest that point (within 3), known or not.
    const hexDist = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs((a.q + a.r) - (b.q + b.r)));
    const n = rule.everyFacingTeleport, f = cast.facing ? cast.facing : { dq: 1, dr: 0 };
    const aim = { q: myTile.q + f.dq * n, r: myTile.r + f.dr * n };
    const cands = (ctx.farFreeNear ? [...ctx.farFreeNear(aim.q, aim.r, 3)] : []).sort((a, b) => hexDist(a, aim) - hexDist(b, aim) || a.q - b.q || a.r - b.r);
    if (!cands.length) { out.status = 'fizzled'; out.notes.push('no free tile 50 hexes ahead'); }
    else {
      const t = cands[0];
      const ally = ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= 1 && ctx.lifeOf(id) < ctx.lifeOf(me)).sort((a, b) => ctx.lifeOf(a) - ctx.lifeOf(b) || a.localeCompare(b))[0];
      out.moves.push({ who: ally || me, q: t.q, r: t.r, reason: 'teleported' });
      out.notes.push(`∀ teleport ${n} hexes ahead to (${t.q},${t.r})`);
      if (ally) out.notes.push(`teleports ally ${ally} (life ${ctx.lifeOf(ally)} < mine ${ctx.lifeOf(me)})`);
    }
  } else if (rule.teleportSelf) {
    // User spec 2026-10-29: the chosen tile within 10 hexes (else a random free one within 10,
    // general_ux_range_cast_target) receives me or the adjacent ally with less life (tie → me).
    const hexDist = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs((a.q + a.r) - (b.q + b.r)));
    let t = cast.target?.kind === 'tile' ? cast.target.ref : null;
    if (t && !(ctx.isFree(t.q, t.r) && hexDist(myTile, t) <= 10)) { out.notes.push(`tile (${t.q},${t.r}) not free within 10 — random tile instead`); t = null; }
    if (!t) {
      const free = ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, 10) : [];
      if (free.length) t = free[parseInt(ctx.sha(seed('teleport')).slice(0, 8), 16) % free.length];
    }
    if (!t) { out.status = 'fizzled'; out.notes.push('no free tile within 10'); }
    else {
      const ally = ctx.peers().filter(id => id !== me && alive(id) && !ctx.enemyOf(me, id) && ctx.dist(me, id) <= 1 && ctx.lifeOf(id) < ctx.lifeOf(me)).sort((a, b) => ctx.lifeOf(a) - ctx.lifeOf(b) || a.localeCompare(b))[0];
      out.moves.push({ who: ally || me, q: t.q, r: t.r, reason: 'teleported' });
      if (ally) out.notes.push(`teleports ally ${ally} (life ${ctx.lifeOf(ally)} < mine ${ctx.lifeOf(me)})`);
    }
  }
  // Banish: an enemy in reach whose World I beat with my World (Space, Souls) lands on a random
  // free tile ~20 hexes away (the farthest known free tile if the map is not that wide yet).
  if (rule.banish) {
    const hexDist = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs((a.q + a.r) - (b.q + b.r)));
    const tgt = recipients[0];
    if (!tgt) { out.status = 'fizzled'; out.notes.push('nobody in reach'); }
    else {
      const gap = elems.reduce((s, el) => s + Math.max(0, myStat(el) - ctx.statFor(tgt, el)), 0);
      if (gap <= 0) { out.status = 'fizzled'; out.notes.push(`${tgt} holds (World ${ctx.statFor(tgt, elems[0])} ≥ mine ${myStat(elems[0])})`); }
      else {
        // ∀ (2026-12-05): 50 hexes away (48–50), else ~20 (18–24)
        const all = ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, cast.every ? 50 : 24) : [];
        const far = all.filter(t => hexDist(myTile, t) >= (cast.every ? 48 : 18));
        const pool = far.length ? far : all.slice().sort((a, b) => hexDist(myTile, b) - hexDist(myTile, a) || a.q - b.q || a.r - b.r).slice(0, 6);
        if (!pool.length) { out.status = 'fizzled'; out.notes.push('no free tile to banish to'); }
        else {
          const t = pool[parseInt(ctx.sha(seed(`banish:${tgt}`)).slice(0, 8), 16) % pool.length];
          out.moves.push({ who: tgt, q: t.q, r: t.r, reason: 'banished' });
          out.notes.push(`banish ${tgt} → (${t.q},${t.r}), ${hexDist(myTile, t)} away`);
        }
      }
    }
  }
  // Creation (2026-12-05): three Earth obstacles (5 hp) in front of me — the hex I face (the clicked neighbour, else my
  // facing, else the neighbour nearest my closest enemy, else the first) and the two beside it, each one that is free.
  // My side walks over them; enemies must wear them down with Matter. ∀: no walls — a Stone Quarry (peer.mjs).
  if (rule.obstacle && cast.every && rule.everyQuarry) out.notes.push('∀ a Stone Quarry rises in front of me');
  else if (rule.obstacle) {
    const all = ctx.neighbours(myTile.q, myTile.r);
    const hd = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs((a.q + a.r) - (b.q + b.r)));
    let c = cast.target?.kind === 'tile' ? all.find(n => n.q === cast.target.ref.q && n.r === cast.target.ref.r) : null;
    if (!c && Number.isInteger(cast.facing?.dq) && Number.isInteger(cast.facing?.dr)) c = { q: myTile.q + cast.facing.dq, r: myTile.r + cast.facing.dr };
    if (!c) {
      const foe = enemiesWithin(10).sort((a, b) => ctx.dist(me, a) - ctx.dist(me, b) || a.localeCompare(b))[0];
      const ft = foe ? ctx.tileOf(foe) : null;
      c = ft ? all.slice().sort((a, b) => hd(a, ft) - hd(b, ft) || a.q - b.q || a.r - b.r)[0] : all[0];
    }
    const walls = c ? all.filter(n => ctx.isFree(n.q, n.r) && hd(n, c) <= 1) : [];
    if (!walls.length) { out.status = 'fizzled'; out.notes.push('no free hex in front for the walls'); }
    else for (const w of walls) out.obstacles.push({ by: me, q: w.q, r: w.r, hp: 5, elem: 'elem_earth' });
  }
  // Spirit Link: the chosen ally's stat (cast.link = {peer_id, stat}; ∀: every stat) is added to mine while the permanent stands.
  if (rule.spiritLink) {
    const ally = cast.link?.peer_id;
    const stats = ['vitality', 'world', 'will', 'matter'];
    if (!ally || ally === me || !alive(ally) || ctx.enemyOf(me, ally)) { out.status = 'fizzled'; out.notes.push('no ally to link'); }
    else for (const sk of cast.every ? stats : [stats.includes(cast.link.stat) ? cast.link.stat : 'vitality']) out.links.push({ on: me, from: ally, stat: sk, value: ctx.baseStat(ally, sk) });
  }
  // Blessing / Curse: the attached effect becomes an unbreakable channel held by this permanent
  // (it re-fires every action while Blessing stands; the attached card is held, discarded with it).
  if (rule.blessAttach) {
    // 2026-12-05: the holder casts the held card from it (stop 'held': no tick); nothing attached → it stands empty.
    if (!cast.attach?.elements?.length) out.notes.push('the Blessing stands empty — select an effect for it');
    else out.channels.push({ on: me, effect_id: cast.attach.effect_id, target: cast.target?.kind === 'character' ? cast.target.ref : null, elements: [...cast.attach.elements], salt: cast.salt || '', stop: 'held', holder: cast.effect_id, card_id: cast.attach.card_id || null });
  }
  // Phantom: peer.mjs spawns a copy of me bound to this permanent.
  if (rule.phantom && out.status === 'done') out.phantom = true;
  // Possess (user ruling 2026-11-17): the reveal carries the creature I picked from my archive
  // (cast.possess = {creature_id, card_id?, name?}) — I play it while the Possess permanent stands in MY
  // holding (peer.mjs spawns it next to me; my hero holds EP). No creature in my archive → the permanent
  // is the Phylactery (peer.mjs: one click shatters the nearest enemy's best permanent, then it is spent).
  if (rule.possess) {
    const pk = cast.possess;
    const pb = pk && typeof pk.bind === 'string' && pk.bind ? pk.bind : null;
    if (cast.every && pb && ctx.lifeOf(pb) > 0 && !ctx.enemyOf(me, pb) && ctx.dist(me, pb) <= 2) {   // ∀ (2026-12-06): a summon of mine
      out.possess = { bind: pb }; out.notes.push(`∀ possess my summon ${pb}`);
    } else if (pk && typeof pk.creature_id === 'string' && pk.creature_id) {
      out.possess = { creature: { creature_id: pk.creature_id, card_id: typeof pk.card_id === 'string' ? pk.card_id : null, name: typeof pk.name === 'string' ? pk.name : null } };
      out.notes.push(`possess ${pk.creature_id} from my archive`);
    } else { out.possess = { phylactery: true }; out.notes.push('no creature in my archive — the Phylactery'); }
  }
  // Vision: a tile → the map around it is revealed to me; an enemy in reach → my World (Time) must beat theirs to see their hand.
  if (rule.vision) {
    {
      const tgt = recipients[0];
      if (!tgt) { out.peeks.push({ by: me, kind: 'quest', every: !!cast.every }); out.notes.push('no enemy in reach — Vision shows where an effect card lies'); }
      else if (myStat(elems[0]) <= ctx.statFor(tgt, elems[0])) { out.status = 'fizzled'; out.notes.push(`${tgt} keeps their hand hidden (World ${ctx.statFor(tgt, elems[0])} ≥ mine ${myStat(elems[0])})`); }
      else out.peeks.push({ by: me, kind: 'hand', of: tgt });
    }
  }
  if (rule.draw) out.draw = rule.draw;
  // Traps (Rule 2/4): the card itself waits under me (Poison, Sleep, Confusion) …
  // Confusion ∀ (2026-12-05): no trap — the permanent stands, its holder casts Confusion from it (peer.mjs permCast).
  if (rule.trap && rule.everyCastFrom && cast.every) {
    if (out.status === 'done' && !cast._channel_tick) { out.notes.push('∀ Confusion stands as a permanent — cast it from there'); out.permanents.push({ on: me, id: cast.effect_id }); }
  } else if (rule.trap && out.status === 'done' && !cast._channel_tick) {
    out.traps.push({ by: me, q: myTile.q, r: myTile.r, effect_id: cast.effect_id, elements: [...elems], card_id: cast.card_id || null, power: TRAP_POWER, trigger: rule.trap.trigger, mode: rule.trap.mode, holder: null });
  }
  // Throw (user 2026-12-07): after the damage, the target's best positive token — a bonus tile token on its tile or a
  // stat (character) token on it — leaves it and lies on my tile as a bonus tile token; ∀ every such token.
  if (rule.throwTokens && recipients.length && out.status === 'done') {
    const tgt = recipients[0], tt = ctx.tileOf(tgt);
    const tile = (ctx.tileTokensAt && tt ? ctx.tileTokensAt(tt.q, tt.r) : []).filter(tk => tk.kind === 'bonus' && tk.value > 0).map(tk => ({ id: tk.id, owner: tk.owner, elem: tk.elem, value: tk.value, item: tk.item || null, from: 'tile' }));
    const stat = (ctx.statTokensOf ? ctx.statTokensOf(tgt) : []).filter(tk => tk.value > 0).map(tk => ({ id: tk.id, owner: tgt, elem: tk.elem, value: tk.value, item: null, from: 'stat' }));
    const cands = [...tile, ...stat].sort((a, b) => b.value - a.value || String(a.id).localeCompare(String(b.id)));
    const take = cast.every ? cands : cands.slice(0, 1);
    for (const it of take) out.pulls.push({ by: me, token_id: it.id, owner: it.owner, elem: it.elem, value: it.value, item: it.item, from: it.from, q: myTile.q, r: myTile.r });
    if (take.length) out.notes.push(`thrown: ${take.length} token(s) of ${tgt} onto my tile`);
  }
  // … or the attached card does, held by this permanent (Traps Mastery).
  if (rule.trapAttach) {
    if (!cast.attach?.elements?.length) { out.status = 'fizzled'; out.notes.push('no effect attached as the trap'); }
    else {
      out.traps.push({ by: me, q: myTile.q, r: myTile.r, effect_id: cast.attach.effect_id, elements: [...cast.attach.elements], card_id: cast.attach.card_id || null, power: TRAP_POWER, trigger: 'targeted', mode: 'damage', holder: cast.effect_id });
      // ∀ (user 2026-12-07): 2 more enter traps of the same effect on random free tiles within 2 (no card of their own).
      if (cast.every && rule.everyExtraTraps) {
        const free = (ctx.freeTilesWithin ? ctx.freeTilesWithin(myTile.q, myTile.r, 2) : []).filter(t => !(t.q === myTile.q && t.r === myTile.r));
        const n = free.length, rng = (salt, m) => parseInt(ctx.sha(seed(salt)).slice(0, 8), 16) % m;
        if (n) {
          const i0 = rng('tm_x0', n), picks = [free[i0]];
          if (n > 1) picks.push(free[(i0 + 1 + rng('tm_x1', n - 1)) % n]);
          for (const p of picks) out.traps.push({ by: me, q: p.q, r: p.r, effect_id: cast.attach.effect_id, elements: [...cast.attach.elements], card_id: null, power: TRAP_POWER, trigger: 'enter', mode: 'damage', holder: cast.effect_id });
          out.notes.push(`∀ ${n > 1 ? 2 : 1} more ${cast.attach.effect_id} trap(s) laid nearby`);
        }
      }
    }
  }
  // Permanent landing on the original cast only. Channel ticks re-fire the
  // behaviour but the card is already in front of the caster — don't double-land it.
  // Every permanent lands on the caster (Possess too since 2026-11-17: it stands in my holding).
  if (rule.permanent && out.status === 'done' && !cast._channel_tick) out.permanents.push({ on: me, id: cast.effect_id });
  // Invisibility ∀ (2026-12-06): my allies within N get the permanent too (no card of theirs — it is temporary).
  if (rule.everyShareAllies && cast.every && out.status === 'done' && !cast._channel_tick)
    for (const a of [...ctx.peers()].filter(id => id !== me && !ctx.enemyOf(me, id) && ctx.lifeOf(id) > 0 && ctx.dist(me, id) <= 2).sort()) out.permanents.push({ on: a, id: cast.effect_id });
  // Register the channel on the original cast; the tick path never re-emits one.
  if (rule.channel && out.status === 'done' && !cast._channel_tick) {
    out.channels.push({
      on: me,
      effect_id: cast.effect_id,
      target: cast.target?.kind === 'character' ? cast.target.ref : null,
      elements: elems,
      salt: cast.salt || '',
      stop: rule.channel.stop,
    });
  }
  out.every = !!cast.every;

  if (failed) {
    // Rule 20: a failed point-buy (token / stat dice, bought at completion) re-emits the last element. Nothing lands.
    return emptied('retry');
  }
  return out;
}
