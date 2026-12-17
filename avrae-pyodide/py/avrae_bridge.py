"""
Browser entry point for running Avrae automation (cogs5e.models.automation.Automation.run) under Pyodide.

The avrae source tree is expected at /avrae (mounted by the JS loader). Everything here is glue:
JSON in -> real StatBlocks/ParsedArguments/Embed -> unmodified Automation.run() -> JSON out.
"""
import dataclasses
import enum
import json
import sys
import types

import avrae_shim

avrae_shim.install()

# --- imports of the *real* avrae code (must come after avrae_shim.install()) ---
from cogs5e.models.automation import Automation  # noqa: E402
from cogs5e.models.sheet.statblock import DESERIALIZE_MAP, StatBlock  # noqa: E402
from utils.argparser import argparse  # noqa: E402
from utils.enums import CritDamageType  # noqa: E402
from cogs5e.models.errors import AvraeException  # noqa: E402
import disnake  # noqa: E402  (our stub package, with a real Embed)


# ---------------------------------------------------------------- context
class _AllEntitlements:
    """`entity.entitlement_entity_id in ids` is always True: the browser has no DDB licensing to enforce."""

    def __contains__(self, item):
        return True


class _DDB:
    async def get_accessible_entities(self, ctx=None, user_id=None, entity_type=None):
        return _AllEntitlements()


class BrowserContext:
    """The tiny slice of AvraeContext that automation reads (author, guild, bot.ddb)."""

    def __init__(self, author_id=0, author_name="Player"):
        self.author = types.SimpleNamespace(
            id=author_id,
            display_name=author_name,
            name=author_name,
            display_avatar=types.SimpleNamespace(url=""),
        )
        self.guild = None
        self.channel = None
        self.prefix = "!"
        self.bot = types.SimpleNamespace(ddb=_DDB())


# ---------------------------------------------------------------- (de)serialisation
def build_statblock(data: dict) -> StatBlock:
    """
    Build a StatBlock from the same dict shape `StatBlock.to_dict()` emits. All keys optional except name:

      {name, stats:{prof_bonus,strength,...}, levels:{...}, attacks:[...], skills:{...}, saves:{...},
       resistances:{resist,immune,vuln,neutral}, spellbook:{...}, ac, max_hp, hp, temp_hp, creature_type}
    """
    kwargs = {}
    for key, value in data.items():
        if key in DESERIALIZE_MAP:
            kwargs[key] = DESERIALIZE_MAP[key].from_dict(value)
        else:
            kwargs[key] = value
    return StatBlock(**kwargs)


def jsonable(value):
    """Recursively convert anything automation can emit (d20 objects, enums, sets, ...) into JSON-safe data."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, enum.Enum):
        return value.value
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [jsonable(v) for v in value]
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return jsonable({f.name: getattr(value, f.name) for f in dataclasses.fields(value)})
    if hasattr(value, "to_dict"):
        try:
            return jsonable(value.to_dict())
        except Exception:
            pass
    return str(value)


def error_json(e: Exception) -> str:
    """AvraeException subclasses (and automation/scripting errors) carry user-facing messages: bad automation, args..."""
    user_facing = isinstance(e, AvraeException) or type(e).__module__.startswith(
        ("cogs5e.models.automation", "aliasing", "draconic", "d20")
    )
    return json.dumps(
        {
            "ok": False,
            "error": {"type": type(e).__name__, "message": str(e), "user_facing": user_facing},
        }
    )


# ---------------------------------------------------------------- the entry point
async def run_automation(payload_json: str) -> str:
    """
    payload = {
      "automation": [...effects...],            # the automation JSON (list of effect dicts)
      "caster":  {...statblock dict...},
      "targets": [{...statblock dict...} | "string target", ...],
      "args": "-d 1d4 adv -t Goblin",           # raw avrae argument string
      "title": "Longsword",                     # embed title (optional)
      "options": {                              # all optional
          "ab_override": int, "dc_override": int, "spell_override": int, "spell_level_override": int,
          "crit_type": 0-3, "allow_caster_ieffects": bool, "allow_target_ieffects": bool, "author_name": str
      }
    }
    returns JSON: {ok, embed, result, caster, targets} or {ok: false, error: {type, message}}
    """
    try:
        payload = json.loads(payload_json)
        options = payload.get("options") or {}

        automation = Automation.from_data(payload["automation"])
        caster = build_statblock(payload["caster"])
        targets = [t if isinstance(t, str) else build_statblock(t) for t in payload.get("targets", [])]
        args = argparse(payload.get("args", ""))

        title = payload.get("title") or caster.name
        embed = disnake.Embed(title=title)
        ctx = BrowserContext(author_name=options.get("author_name", "Player"))

        result = await automation.run(
            ctx,
            embed,
            caster,
            targets,
            args,
            combat=None,
            ab_override=options.get("ab_override"),
            dc_override=options.get("dc_override"),
            spell_override=options.get("spell_override"),
            spell_level_override=options.get("spell_level_override"),
            title=title,
            crit_type=CritDamageType(options.get("crit_type", 0)),
            allow_caster_ieffects=options.get("allow_caster_ieffects", True),
            allow_target_ieffects=options.get("allow_target_ieffects", True),
        )

        return json.dumps(
            {
                "ok": True,
                "embed": embed.to_dict(),
                "result": jsonable(result.to_dict()),
                "caster_needs_commit": result.caster_needs_commit,
                # post-run state, so the host app can persist hp/temp hp/counters
                "caster": jsonable(caster.to_dict()),
                "targets": [jsonable(t.to_dict()) if isinstance(t, StatBlock) else t for t in targets],
            }
        )
    except Exception as e:
        return error_json(e)
