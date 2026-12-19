"""
Combat for the browser: initiative order, turns and initiative effects, on top of avrae's real Combat classes.

Every call is stateless: the saved combat (avrae's own `Combat.to_dict()`) plus one action go in, and the updated
combat comes out. The rules live in avrae. This file only replaces what `cogs5e.initiative.cog` and
`cogs5e.initiative.buttons` do around them: look things up, call the model, and report what happened.
"""
import copy
import json
import types
from typing import List

from avrae_bridge import BrowserContext, build_statblock, error_json, jsonable  # must come first: installs the shim

import disnake  # (our stub package, with a real Embed)
import gamedata
import pydantic
from automation_common.validation.models import AttackModel
from automation_common.validation.utils import format_validation_error
from cogs5e.initiative import (
    Combat, CombatantGroup, CombatantType, CombatOptions, InitiativeEffect, MonsterCombatant, PlayerCombatant,
)
from cogs5e.initiative.combatant import Combatant
from cogs5e.initiative.combatant_builders import CombatantNameBuilder
from cogs5e.initiative.utils import create_combatant_id, get_turn_str_content
from cogs5e.models.character import Character
from cogs5e.models.errors import InvalidArgument, NoSelectionElements
from cogs5e.models.homebrew.bestiary import _monster_factory_bestiary_builder
from cogs5e.models.sheet.attack import Attack
from cogs5e.models.sheet.spellcasting import Spellbook
from cogs5e.models.sheet.statblock import DESERIALIZE_MAP
from cogs5e.utils import actionutils, targetutils
from d20 import roll
from gamedata.monster import MonsterCastableSpellbook
from utils.argparser import ParsedArguments, argparse
from utils.enums import CritDamageType

STATBLOCK_FIELDS = (*DESERIALIZE_MAP, "ac", "max_hp", "hp", "temp_hp", "creature_type")


# ---------------------------------------------------------------- avrae objects without a bot
def _character_key(data):
    return str(data["owner"]), data["upstream"]


class _Characters:
    """Stands in for the `mdb.characters` collection, which is where PlayerCombatant loads its character from."""

    def __init__(self, characters):
        self._by_key = {_character_key(c): c for c in characters}

    async def find_one(self, query):
        return copy.deepcopy(self._by_key.get(_character_key(query)))  # avrae modifies what it is given


class CombatContext(BrowserContext):
    def __init__(self, characters, options):
        super().__init__(author_name=options.get("author_name", "Player"))
        self.bot.mdb = types.SimpleNamespace(characters=_Characters(characters))
        self._settings = types.SimpleNamespace(crit_type=CritDamageType.NORMAL)

    async def get_server_settings(self):
        return self._settings


class BrowserCombat(Combat):
    """The real Combat, minus Discord and Mongo: the caller persists the returned JSON instead."""

    async def commit(self, ctx):
        pass

    async def final(self, ctx):
        pass

    async def select_combatant(self, ctx, name, choice_message=None, select_group=False):
        """Avrae asks the user when a name is ambiguous. There is nobody to ask here, so that is an error."""
        return _pick(name, self.get_combatants(groups=select_group), lambda c: c.name, "combatant")


def _pick(query, options, name_of, kind):
    """Find by id, then by exact name, then by a partial name that matches only one option."""
    query = str(query).strip("\"'")
    for option in options:
        if getattr(option, "id", None) == query:
            return option
    lowered = query.lower()
    for option in options:
        if name_of(option).lower() == lowered:
            return option
    partial = [o for o in options if lowered in name_of(o).lower()]
    if len(partial) == 1:
        return partial[0]
    if partial:
        raise InvalidArgument(f"`{query}` matches more than one {kind}: {', '.join(name_of(o) for o in partial)}.")
    raise NoSelectionElements(f"No {kind} matches `{query}`.")


def _members(target):
    """A group's combatants (a copy, since actions can change the group), or just the combatant itself."""
    return list(target.get_combatants()) if isinstance(target, CombatantGroup) else [target]


# ---------------------------------------------------------------- loading
def _walk_raw_combatants(raw_combatants):
    for raw in raw_combatants:
        if raw["type"] == CombatantType.GROUP.value:
            yield from _walk_raw_combatants(raw["combatants"])
        else:
            yield raw


async def _load_combat(raw, characters, ctx):
    if raw is None:
        raise InvalidArgument("There is no active combat. Start one first.")
    known = {_character_key(c) for c in characters}
    for c in _walk_raw_combatants(raw["combatants"]):
        # avrae quietly downgrades a player whose character is gone to a generic combatant. Here that is a caller
        # mistake, and saving the result would lose the link to the character.
        if c["type"] == CombatantType.PLAYER.value and (str(c["character_owner"]), c["character_id"]) not in known:
            raise InvalidArgument(f"The character for {c['name']} was not passed in `characters`.")
    return await BrowserCombat.from_dict(raw, ctx)


def _normalise_attack(data):
    if "automation" in data:
        data.setdefault("_v", 2)  # without it avrae reads the attack as its pre-automation format
    return data


def _validated_attack(data):
    """
    Checks and cleans up an attack the way `!a import` does before it is saved, e.g. an empty optional field such as
    `duration: ""` becomes None. Automation that Avrae would refuse to import is an error with the same message.
    """
    try:
        [model] = pydantic.parse_obj_as(List[AttackModel], [_normalise_attack(data)], type_name="AttackList")
    except pydantic.ValidationError as e:
        raise InvalidArgument(f"This is not a valid attack: ```py\n{format_validation_error(e)}\n```") from e
    return model.dict()


def _statblock_from(data):
    data = copy.deepcopy(data)  # avrae modifies what it is given
    data["attacks"] = [_validated_attack(a) for a in data.get("attacks") or []]
    return build_statblock({k: data[k] for k in ("name", *STATBLOCK_FIELDS) if data.get(k) is not None})


FEATURE_LISTS = ("traits", "actions", "bonus_actions", "reactions", "legactions", "mythic", "lair", "regional")


def _monster_from(creature):
    """A Monster from one creature of Bestiary Builder's Avrae export, parsed by the code behind `!bestiary import`."""
    creature = copy.deepcopy(creature)
    for key in FEATURE_LISTS:
        for feature in creature.get(key) or []:
            automation = feature.get("automation") or []
            for attack in automation if isinstance(automation, list) else [automation]:
                _normalise_attack(attack)
    try:
        return _monster_factory_bestiary_builder(creature, "Bestiary Builder")
    except (KeyError, TypeError, ValueError) as e:
        # the importer validates the automation itself, but not the rest of the creature
        raise InvalidArgument(f"{creature.get('name')} could not be read ({type(e).__name__}: {e}).") from e


# ---------------------------------------------------------------- actions
# Each returns {"messages": [...], ...extra output keys}. The payloads are documented in src/combatTypes.ts.
async def _add(combat, ctx, action):
    kind = CombatantType(action.get("kind", "monster"))
    if kind == CombatantType.GROUP:
        raise InvalidArgument("Add combatants with a `group` name instead of adding a group directly.")
    if kind == CombatantType.PLAYER:
        added = [await _new_player(combat, ctx, action)]
    else:
        builder = CombatantNameBuilder(action.get("name") or _creature_data(action)["name"], combat)
        count = min(max(int(action.get("count", 1)), 1), 25)
        added = (_new_creature(combat, ctx, action, kind, builder) for _ in range(count))

    messages = []
    for combatant, shown_init in added:  # one at a time, because the next name depends on who is in combat
        combatant.notes = action.get("notes")
        if (group_name := action.get("group")) is not None:
            group = combat.get_group(group_name, create=combatant.init)
            group.add_combatant(combatant)
            joined = f"{group.init} as part of group {group.name}"
        else:
            combat.add_combatant(combatant)
            joined = shown_init
        messages.append(f"{combatant.name} was added to combat with initiative {joined}.")
    return {"messages": messages}


def _creature_data(action):
    return action.get("creature") or action["combatant"]


def _ownership(ctx, action):
    return action.get("controller_id", ctx.author.id), bool(action.get("private", False))


async def _new_player(combat, ctx, action):
    """Returns (combatant, initiative as text), like _new_creature."""
    ref = action["combatant"]
    character = await Character.from_bot_and_ids(ctx.bot, ref["owner"], ref["upstream"])
    if combat.get_combatant(character.name, strict=True) is not None:
        raise InvalidArgument("Combatant already exists.")
    init, shown_init = _roll_initiative(combat, CombatantType.PLAYER, character.skills.initiative, action)
    controller, private = _ownership(ctx, action)
    return PlayerCombatant.from_character(character, ctx, combat, controller, init, private), shown_init


def _new_creature(combat, ctx, action, kind, names):
    data = _creature_data(action)
    source = _monster_from(data) if action.get("creature") else _statblock_from(data)
    init, shown_init = _roll_initiative(combat, kind, source.skills.initiative, action)
    controller, private = _ownership(ctx, action)

    # the private attributes are the ones StatBlock.to_dict() saves
    kwargs = {k: getattr(source, f"_{k}") for k in STATBLOCK_FIELDS}
    if kind == CombatantType.MONSTER:
        klass = MonsterCombatant
        kwargs["spellbook"] = MonsterCastableSpellbook.copy(source.spellbook)
        kwargs["monster_name"] = data.get("monster_name") or data["name"]
    else:
        klass = Combatant
        # a creature has a monster's spellbook, which avrae cannot load back for a generic combatant
        kwargs["spellbook"] = Spellbook.from_dict(Spellbook.to_dict(source.spellbook))
    return klass(ctx, combat, create_combatant_id(), names.next(), controller, private, init, **kwargs), shown_init


def _roll_initiative(combat, kind, skill, action):
    """Returns (initiative, the same as text). Follows !init madd, including the static `initscore` option."""
    if (fixed := action.get("init")) is not None:
        return int(fixed), str(int(fixed))
    args = argparse(action.get("args", ""))
    adv = args.adv(boolwise=True)
    bonus = args.join("b", "+")
    if kind == CombatantType.MONSTER and combat.options.initscore:
        dice = str(10 + skill.value + {True: 5, False: -5}.get(adv, 0))
    else:
        dice = skill.d20(base_adv=adv)
    result = roll(f"{dice}+{bonus}" if bonus else dice)
    return result.total, result.result


async def _remove(combat, ctx, action):
    combatant = await combat.select_combatant(ctx, action["combatant"], select_group=True)
    current = combat.current_combatant
    if combatant is current:
        raise InvalidArgument("You cannot remove a combatant on their own turn.")
    if combatant.group is not None and combatant.get_group() is current and len(current) <= 1:
        raise InvalidArgument("You cannot remove a combatant if they are the only remaining combatant in this turn.")
    combat.remove_combatant(combatant)
    return {"messages": [f"{combatant.name} removed from combat."]}


def _set_max_hp(combatant, value):
    if int(value) < 1:
        raise InvalidArgument("Max HP must be at least 1.")
    combatant.max_hp = int(value)


def _modify_hp(combatant, value):
    if combatant.hp is None:
        combatant.set_hp(0)
    combatant.modify_hp(int(value))


def _set_resistances(combatant, value):
    for damage_type, resist_type in value.items():
        combatant.set_resist(damage_type.lower(), resist_type)


# name and init apply to a group itself, these to each of its members (as in !init opt), in this order
MEMBER_CHANGES = {
    "max_hp": _set_max_hp,
    "hp": lambda c, value: c.set_hp(int(value)),
    "modify_hp": _modify_hp,
    "temp_hp": lambda c, value: setattr(c, "temp_hp", int(value)),
    "ac": lambda c, value: setattr(c, "ac", int(value)),
    "notes": lambda c, value: setattr(c, "notes", value),
    "private": lambda c, value: setattr(c, "is_private", bool(value)),
    "controller_id": lambda c, value: setattr(c, "controller_id", int(value)),
    "resistances": _set_resistances,
    "group": lambda c, value: c.set_group(value),
}


async def _update(combat, ctx, action):
    target = await combat.select_combatant(ctx, action["combatant"], select_group=True)
    changes = action["changes"]
    if unknown := set(changes) - {"name", "init", *MEMBER_CHANGES}:
        raise InvalidArgument(f"Cannot change {', '.join(sorted(unknown))}.")

    if name := changes.get("name"):
        existing = combat.get_combatant(name, strict=True)
        if existing is not None and existing is not target:
            raise InvalidArgument(f"There is already another combatant with the name {name}.")
        target.name = name
    if "init" in changes:
        _set_initiative(combat, target, int(changes["init"]))
    for combatant in _members(target):
        for key, apply in MEMBER_CHANGES.items():
            if key in changes:
                apply(combatant, changes[key])
    return {"messages": [f"Updated {target.name}."]}


def _set_initiative(combat, target, init):
    if target is combat.current_combatant:
        raise InvalidArgument("You cannot change a combatant's initiative on their own turn.")
    if target.group is not None:
        raise InvalidArgument("This combatant takes its initiative from its group. Change the group instead.")
    target.init = init
    for c in _members(target):
        c.init = init
    combat.sort_combatants()


def _dead_monsters(combat, combatants):
    if not combat.options.deathdelete:
        return []
    return [c for c in combatants if isinstance(c, MonsterCombatant) and c.hp is not None and c.hp <= 0]


def _remove_dead(combat, dead):
    for c in dead:
        combat.remove_combatant(c)
    return [f"{c.name} automatically removed from combat." for c in dead]


def _turn_message(combat):
    """The message Avrae posts in Discord when the turn changes."""
    return get_turn_str_content(combat) if combat.current_combatant is not None else None


async def _next_turn(combat, ctx, action):
    # dead monsters go at the end of their own turn, and only after advancing, so the removal cannot shift the turn
    current = combat.current_combatant
    dead = _dead_monsters(combat, _members(current)) if current is not None else []
    changed_round, messages = combat.advance_turn()
    messages += _remove_dead(combat, dead)
    return {"messages": messages, "changed_round": changed_round, "turn_message": _turn_message(combat)}


async def _previous_turn(combat, ctx, action):
    combat.rewind_turn()
    return {"turn_message": _turn_message(combat)}


async def _goto_turn(combat, ctx, action):
    if action.get("combatant") is not None:
        combat.goto_turn(await combat.select_combatant(ctx, action["combatant"], select_group=True), True)
    else:
        combat.goto_turn(int(action["init"]))
    return {"turn_message": _turn_message(combat)}


async def _skip_rounds(combat, ctx, action):
    dead = [c for c in _dead_monsters(combat, combat.get_combatants()) if c is not combat.current_combatant]
    messages = combat.skip_rounds(int(action.get("rounds", 1))) + _remove_dead(combat, dead)
    return {"messages": messages, "turn_message": _turn_message(combat)}


async def _reroll(combat, ctx, action):
    messages = [f"Rerolled initiative! New order:\n{combat.reroll_dynamic()}"]
    if action.get("restart"):
        combat.round_num = 0
    if action.get("remove_effects"):
        for c in combat.get_combatants():
            c.remove_all_effects()
        messages.append("Removed effects from all combatants.")
    return {"messages": messages}


async def _set_options(combat, ctx, action):
    _apply_options(combat.options, action["options"])
    return {}


def _apply_options(options, changes):
    if unknown := set(changes) - {"dynamic", "turnnotif", "deathdelete", "initscore", "name"}:
        raise InvalidArgument(f"Unknown combat options: {', '.join(sorted(unknown))}.")
    for key, value in changes.items():
        setattr(options, key, value)


async def _targets(combat, ctx, action, args):
    """Explicit `targets` first, then avrae's own handling of `-t name` and `-t "name|args"`."""
    targets = []
    for ref in action.get("targets") or []:
        targets.extend(_members(await combat.select_combatant(ctx, ref, select_group=True)))
    return targets + await targetutils.definitely_combat(ctx, combat, args, allow_groups=True)


async def _add_effect(combat, ctx, action):
    """The same options as `!init effect`, e.g. args = '-dur 10 conc -ac +2 -desc "Shielded"'."""
    args = argparse(action.get("args", ""))
    tick_on = None
    if (tick_on_name := args.last("tickon")) is not None:
        tick_on = (await combat.select_combatant(ctx, tick_on_name)).id
    parent = None
    if (parent_arg := args.last("parent")) is not None:
        owner_name, separator, effect_name = parent_arg.partition("|")
        if not separator:
            raise InvalidArgument("`parent` arg must be formatted `COMBATANT|EFFECT_NAME`")
        owner = await combat.select_combatant(ctx, owner_name)
        parent = _pick(effect_name, owner.get_effects(), lambda e: e.name, "effect")

    targets = await _targets(combat, ctx, action, args)
    if not targets:
        raise InvalidArgument("Pass at least one target for the effect.")
    name, messages = action["name"], []
    for target in targets:
        if any(e.name.lower() == name.lower() for e in target.get_effects()):
            messages.append(f"{target.name} already has the effect {name}.")
            continue
        effect = InitiativeEffect.new(
            combat,
            target,
            name=name,
            effect_args=args,
            duration=args.last("dur", -1, int),
            end_on_turn_end=args.last("end", False, bool),
            concentration=args.last("conc", False, bool),
            desc=args.last("desc"),
            tick_on_combatant_id=tick_on,
            hidden=args.last("h", False, bool),
        )
        dropped = target.add_effect(effect)["conc_conflict"]
        if parent is not None:
            effect.set_parent(parent)
        messages.append(f"Added effect {name} to {target.name}.")
        if dropped:
            messages.append(f"Removed {', '.join(e.name for e in dropped)} due to concentration conflict!")
    return {"messages": messages}


async def _remove_effect(combat, ctx, action):
    target = await combat.select_combatant(ctx, action["combatant"], select_group=True)
    messages = []
    for c in _members(target):
        if action.get("effect") is None:
            c.remove_all_effects()
            messages.append(f"All effects removed from {c.name}.")
        else:
            effect = _pick(action["effect"], c.get_effects(), lambda e: e.name, "effect")
            effect.remove()
            messages.append(f"Effect {effect.name} removed from {c.name}.")
    return {"messages": messages}


async def _attack(combat, ctx, action):
    """Run one of the caster's attacks by name, or any attack object, through avrae's own attack runner."""
    if action.get("caster") is not None:
        caster = await combat.select_combatant(ctx, action["caster"])
    else:
        caster = combat.current_combatant
        if caster is None:
            raise InvalidArgument("It is nobody's turn, so pass a `caster`.")
        if isinstance(caster, CombatantGroup):
            raise InvalidArgument(f"It is the turn of the group {caster.name}, so pass which member is the `caster`.")

    if isinstance(action["attack"], dict):
        attack = Attack.from_dict(_validated_attack(copy.deepcopy(action["attack"])))
    else:
        attacks = list(caster.attacks)
        if (effect_id := action.get("effect_id")) is not None:
            attacks = [a for a in attacks if _granting_effect_id(a) == effect_id]
        attack = _pick(action["attack"], attacks, lambda a: a.name, "attack")
    overrides = ("ab_override", "dc_override", "spell_override", "spell_level_override")
    attack.__run_automation_kwargs__ = {
        **attack.__run_automation_kwargs__,
        **{k: action[k] for k in overrides if action.get(k) is not None},
    }

    args = argparse(action.get("args", ""))
    targets = await _targets(combat, ctx, action, args)
    embed = disnake.Embed(color=caster.get_color())
    result = await actionutils.run_attack(ctx, embed, args, caster, attack, targets, combat)
    return {"embed": embed.to_dict(), "result": jsonable(result.to_dict())}


def _granting_effect_id(attack):
    effect = attack.__run_automation_kwargs__.get("ieffect")
    return effect.id if effect is not None else None


async def _press_button(combat, ctx, action):
    """What ButtonHandler.handle does in Discord, without the message updates."""
    combatant = await combat.select_combatant(ctx, action["combatant"])
    effect = _pick(action["effect"], combatant.get_effects(), lambda e: e.name, "effect")
    button = _pick(action["button"], effect.buttons, lambda b: b.label, "button")
    spell = None
    if button.granting_spell_id is not None:
        spell = gamedata.compendium.lookup_entity(gamedata.Spell.entity_type, button.granting_spell_id)

    verb = button.verb if button.verb is not None else f"uses {button.label}"
    embed = disnake.Embed(color=combatant.get_color(), title=f"{combatant.get_title_name()} {verb}!")
    result = await actionutils.run_automation(
        ctx=ctx,
        embed=embed,
        args=ParsedArguments.empty_args(),
        caster=combatant,
        automation=button.automation,
        targets=[],
        combat=combat,
        ieffect=effect,
        allow_caster_ieffects=False,  # as in Discord: the bearer's own damage bonuses do not boost e.g. burn damage
        ab_override=button.override_default_attack_bonus,
        dc_override=button.override_default_dc,
        spell_override=button.override_default_casting_mod,
        spell=spell,
        spell_level_override=button.granting_spell_cast_level,
        from_button=True,
        original_choice=button.original_choice,
    )
    return {"embed": embed.to_dict(), "result": jsonable(result.to_dict())}


async def _start(combat, ctx, action):
    _apply_options(combat.options, action.get("options") or {})
    return {"messages": ["Combat started."]}


async def _end(combat, ctx, action):
    for c in combat.combatants:
        c.on_remove()
    return {"messages": [f"Combat ended after {combat.round_num} rounds."]}


async def _view_only(combat, ctx, action):
    return {}


ACTIONS = {
    "start": _start,
    "end": _end,
    "view": _view_only,
    "add": _add,
    "remove": _remove,
    "update": _update,
    "next_turn": _next_turn,
    "previous_turn": _previous_turn,
    "goto_turn": _goto_turn,
    "skip_rounds": _skip_rounds,
    "reroll": _reroll,
    "set_options": _set_options,
    "add_effect": _add_effect,
    "remove_effect": _remove_effect,
    "attack": _attack,
    "press_button": _press_button,
}


# ---------------------------------------------------------------- the derived view
def _ref(combatant):
    return None if combatant is None else {"id": combatant.id, "name": combatant.name}


def _view(combat):
    current = combat.current_combatant
    return {
        "round": combat.round_num,
        "turn": combat.turn_num,
        "current": _ref(current),
        "next": _ref(combat.next_combatant),
        "order": [
            {
                **_ref(c),
                "init": c.init,
                "is_group": isinstance(c, CombatantGroup),
                "member_ids": [m.id for m in _members(c)],
            }
            for c in combat.combatants
        ],
        "combatants": [_view_combatant(c, current) for c in combat.get_combatants()],
        "summary": combat.get_summary(private=True),
    }


def _view_combatant(c, current):
    resistances = c.resistances
    return {
        "id": c.id,
        "name": c.name,
        "kind": c.type.value,
        "group_id": c.group,
        "init": c.init,
        "is_current": current is not None and (c is current or c.group == current.id),
        "hp": c.hp,
        "max_hp": c.max_hp,  # max_hp, ac and resistances include effects; the saved combat keeps the base values
        "temp_hp": c.temp_hp,
        "ac": c.ac,
        "notes": c.notes,
        "private": c.is_private,
        "is_concentrating": c.is_concentrating(),
        "resistances": {k: [str(r) for r in resistances[k]] for k in ("resist", "immune", "vuln", "neutral")},
        "summary": c.get_summary(private=True),
        "status": c.get_status(private=True),
        "attacks": [
            {
                "name": a.name,
                "activation_type": a.activation_type.value if a.activation_type is not None else None,
                "effect_id": _granting_effect_id(a),
            }
            for a in c.attacks
        ],
        "effects": [
            {
                "id": e.id,
                "name": e.name,
                "description": e.desc,
                "text": e.get_str(description=False),
                "remaining": e.remaining,
                "concentration": e.concentration,
                "hidden": e.hidden,
                "parent": e.parent.to_dict() if e.parent else None,
                "buttons": [{"id": b.id, "label": b.label, "style": int(b.style)} for b in e.buttons],
            }
            for e in c.get_effects()
        ],
    }


def _effects_by_id(combat):
    return {
        e.id: {"combatant_id": c.id, "combatant": c.name, "effect_id": e.id, "name": e.name}
        for c in combat.get_combatants()
        for e in c.get_effects()
    }


def _characters_in(combat):
    return {
        (str(c.character_owner), c.character_id): c.character
        for c in combat.get_combatants()
        if isinstance(c, PlayerCombatant)
    }


def _save_character(original, used):
    """The character's new state, or the original if it is not in combat. `live` was taken out, so it is put back."""
    character = used.get(_character_key(original))
    return original if character is None else {**character.to_dict(), "live": original.get("live")}


# ---------------------------------------------------------------- the entry point
async def run_combat_action(payload_json: str) -> str:
    """
    payload = {
      "combat": {...} | null,        # the `combat` from the previous call; ignored by the `start` action
      "characters": [...],           # avrae Character dicts, needed for combatants of kind "player"
      "action": {"type": "next_turn" | "attack" | ..., ...},
      "options": {"author_name": str}
    }
    returns JSON: {ok, combat, characters, view, messages, effects_added, effects_removed, ...}
    or {ok: false, error}. Nothing has changed on an error: keep using the combat you passed in.
    """
    try:
        payload = json.loads(payload_json)
        action = payload["action"]
        kind = action["type"]
        if kind not in ACTIONS:
            raise InvalidArgument(f"Unknown combat action: {kind}.")

        # A live sheet integration would queue syncs to D&D Beyond or Dicecloud, so avrae gets the characters without it.
        characters = payload.get("characters") or []
        detached = [{**c, "live": None} for c in characters]

        # avrae caches these by id for a few seconds, which would shadow the state that was just passed in
        Character._cache.clear()
        Combat._cache.clear()

        ctx = CombatContext(detached, payload.get("options") or {})
        if kind == "start":
            combat = BrowserCombat.new("0", 0, ctx.author.id, CombatOptions(), ctx)
        else:
            combat = await _load_combat(payload.get("combat"), characters, ctx)

        effects_before, used_characters = _effects_by_id(combat), _characters_in(combat)
        output = await ACTIONS[kind](combat, ctx, action)
        effects_after = _effects_by_id(combat)
        used_characters.update(_characters_in(combat))

        ended = kind == "end"
        return json.dumps(
            {
                "ok": True,
                "combat": None if ended else jsonable(combat.to_dict()),
                "characters": jsonable([_save_character(c, used_characters) for c in characters]),
                "view": None if ended else jsonable(_view(combat)),
                "effects_added": [v for k, v in effects_after.items() if k not in effects_before],
                "effects_removed": [v for k, v in effects_before.items() if k not in effects_after],
                "messages": [],
                **output,
            }
        )
    except Exception as e:
        return error_json(e)
