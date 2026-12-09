// Attack and skill packets, decoded. Layouts verified against the client's packet readers (Online.js).
//
// Normal attacks: src u32 @2, target u32 @6, startTime @10, attackMT @14, attackedMT @18, then
//   0x8a  ZC_NOTIFY_ACT    damage i16 @22, count i16 @24, action u8 @26, leftDamage i16 @27
//   0x2e1 ZC_NOTIFY_ACT2   damage i32 @22, count i16 @26, action u8 @28, leftDamage i32 @29
//   0x8c8 ZC_NOTIFY_ACT3   damage i32 @22, (pad @26) count i16 @27, action u8 @29, leftDamage i32 @30
// Skills: skillId u16 @2, src u32 @4, target u32 @8, startTime @12, attackMT @16, attackedMT @20, then
//   0x114 ZC_NOTIFY_SKILL           damage i16 @24 (total over all hits)
//   0x115 ZC_NOTIFY_SKILL_POSITION  x @24, y @26, damage i16 @28
//   0x1de ZC_NOTIFY_SKILL2          damage i32 @24

const { u16, u32, i16, i32 } = require('./packets');

// Normal-attack action types that carry damage (others: 1 pick up, 2 sit, 3 stand, 11 lucky dodge...).
const DAMAGE_ACTIONS = new Set([0, 4, 8, 9, 10, 13]);

// { source, target, damage, skill, action } for an attack or skill packet, else null.
// skill is null for normal attacks; action is null for skills. damage includes the left hand.
function readAction(id, p) {
  const act = (dmg, left, action) => ({ source: u32(p, 2), target: u32(p, 6), damage: dmg + Math.max(0, left), skill: null, action });
  const skill = (dmg) => ({ source: u32(p, 4), target: u32(p, 8), damage: dmg, skill: u16(p, 2), action: null });
  switch (id) {
    case 0x8a:
      return act(i16(p, 22), i16(p, 27), p[26]);
    case 0x2e1:
      return act(i32(p, 22), i32(p, 29), p[28]);
    case 0x8c8:
      return act(i32(p, 22), i32(p, 30), p[29]);
    case 0x114:
      return skill(i16(p, 24));
    case 0x115:
      return skill(i16(p, 28));
    case 0x1de:
      return skill(i32(p, 24));
  }
  return null;
}

// True for normal attacks that are attacks (not sitting, picking up...) and for every skill.
const isAttack = (a) => a.action === null || DAMAGE_ACTIONS.has(a.action);

module.exports = { readAction, isAttack, DAMAGE_ACTIONS };
