"""Small real (non-stub) implementations of the few disnake/pydantic pieces that automation and combat really use."""
import copy
import datetime
import enum


class ButtonStyle(enum.IntEnum):
    """disnake.ButtonStyle: saved as an int in an initiative effect's buttons."""

    primary = 1
    secondary = 2
    success = 3
    danger = 4
    link = 5
    blurple = 1
    grey = 2
    gray = 2
    green = 3
    red = 4
    url = 5


def _own_annotations(cls):
    try:  # Python 3.14+: annotations are lazy, and some names only exist under TYPE_CHECKING
        import annotationlib
    except ImportError:
        return cls.__dict__.get("__annotations__", {})
    return annotationlib.get_annotations(cls, format=annotationlib.Format.FORWARDREF)


class BaseModel:
    """
    The slice of pydantic v1's BaseModel that CombatOptions and the settings classes use: defaults, parse_obj, dict.
    It does not validate, apart from turning raw values back into enums where the default is an enum member.
    """

    def __init__(self, **data):
        object.__setattr__(self, "__fields_set__", set())
        defaults = self._field_defaults()
        for name, default in defaults.items():
            object.__setattr__(self, name, copy.deepcopy(default))
        for name, value in data.items():
            if name in defaults:
                setattr(self, name, value)

    def __setattr__(self, name, value):
        default = self._field_defaults().get(name)
        if isinstance(default, enum.Enum) and not isinstance(value, enum.Enum):
            value = type(default)(value)
        object.__setattr__(self, name, value)
        self.__fields_set__.add(name)

    @classmethod
    def _field_defaults(cls):
        if "_defaults_cache" not in cls.__dict__:
            cls._defaults_cache = {
                name: getattr(cls, name, None) for klass in reversed(cls.__mro__) for name in _own_annotations(klass)
            }
        return cls._defaults_cache

    @classmethod
    def parse_obj(cls, obj):
        return cls(**obj)

    def dict(self, *, exclude_unset=False):
        return {
            name: getattr(self, name)
            for name in self._field_defaults()
            if not exclude_unset or name in self.__fields_set__
        }


class _Unvalidated:
    def __init__(self, data):
        self._data = data

    def dict(self):
        return self._data


def parse_obj_as(type_, obj, *, type_name=None):
    """pydantic v1's parse_obj_as for a list of automation_common models, which are stubs here: nothing is validated."""
    return [_Unvalidated(item) for item in obj]


class Embed:
    """Minimal stand-in for disnake.Embed: keeps data, serialises to the Discord embed JSON shape."""

    def __init__(self, *, title=None, description=None, colour=None, color=None, url=None, timestamp=None, type="rich"):
        self.title = title
        self.description = description
        self.colour = colour if colour is not None else color
        self.url = url
        self.timestamp = timestamp
        self.type = type
        self._fields = []
        self._footer = None
        self._author = None
        self._thumbnail = None
        self._image = None

    color = property(lambda self: self.colour, lambda self, v: setattr(self, "colour", v))

    @property
    def fields(self):
        return [_Obj(**f) for f in self._fields]

    def add_field(self, name, value, *, inline=True):
        self._fields.append({"name": str(name), "value": str(value), "inline": inline})
        return self

    def insert_field_at(self, index, name, value, *, inline=True):
        self._fields.insert(index, {"name": str(name), "value": str(value), "inline": inline})
        return self

    def set_field_at(self, index, name, value, *, inline=True):
        self._fields[index] = {"name": str(name), "value": str(value), "inline": inline}
        return self

    def remove_field(self, index):
        del self._fields[index]

    def clear_fields(self):
        self._fields.clear()
        return self

    def set_footer(self, *, text=None, icon_url=None):
        self._footer = {"text": text, "icon_url": icon_url}
        return self

    def set_author(self, *, name, url=None, icon_url=None):
        self._author = {"name": name, "url": url, "icon_url": icon_url}
        return self

    def set_thumbnail(self, url=None):
        self._thumbnail = {"url": url}
        return self

    def set_image(self, url=None):
        self._image = {"url": url}
        return self

    def to_dict(self):
        out = {"type": self.type, "fields": list(self._fields)}
        for key in ("title", "description", "url"):
            if getattr(self, key) is not None:
                out[key] = getattr(self, key)
        if self.colour is not None:
            out["color"] = int(getattr(self.colour, "value", self.colour))
        if self._footer and (self._footer["text"] or self._footer["icon_url"]):
            out["footer"] = {k: v for k, v in self._footer.items() if v}
        if self._author:
            out["author"] = {k: v for k, v in self._author.items() if v}
        if self._thumbnail:
            out["thumbnail"] = self._thumbnail
        if self._image:
            out["image"] = self._image
        if isinstance(self.timestamp, datetime.datetime):
            out["timestamp"] = self.timestamp.isoformat()
        return out


class _Obj:
    def __init__(self, **kw):
        self.__dict__.update(kw)


class BadArgument(Exception):
    pass


class ExpectedClosingQuoteError(Exception):
    def __init__(self, close_quote):
        self.close_quote = close_quote
        super().__init__(f"Expected closing {close_quote}.")


class StringView:
    """Port of discord.py's ext.commands.view.StringView (MIT), which avrae's CustomStringView extends."""

    def __init__(self, buffer):
        self.index = 0
        self.buffer = buffer
        self.end = len(buffer)
        self.previous = 0

    @property
    def current(self):
        return None if self.eof else self.buffer[self.index]

    @property
    def eof(self):
        return self.index >= self.end

    def undo(self):
        self.index = self.previous

    def skip_ws(self):
        pos = 0
        while not self.eof:
            try:
                current = self.buffer[self.index + pos]
                if not current.isspace():
                    break
                pos += 1
            except IndexError:
                break
        self.previous = self.index
        self.index += pos
        return self.previous != self.index

    def skip_string(self, string):
        strlen = len(string)
        if self.buffer[self.index : self.index + strlen] == string:
            self.previous = self.index
            self.index += strlen
            return True
        return False

    def read_rest(self):
        result = self.buffer[self.index :]
        self.previous = self.index
        self.index = self.end
        return result

    def read(self, n):
        result = self.buffer[self.index : self.index + n]
        self.previous = self.index
        self.index += n
        return result

    def get(self):
        try:
            result = self.buffer[self.index + 1]
        except IndexError:
            result = None
        self.previous = self.index
        self.index += 1
        return result

    def get_word(self):
        pos = 0
        while not self.eof:
            try:
                current = self.buffer[self.index + pos]
                if current.isspace():
                    break
                pos += 1
            except IndexError:
                break
        self.previous = self.index
        result = self.buffer[self.index : self.index + pos]
        self.index += pos
        return result


def escape_markdown(text, as_needed=False, ignore_links=True):
    import re

    if not as_needed:
        return re.sub(r"([\\_*`~|>])", r"\\\1", text)
    return re.sub(r"([\\_*`~|])", r"\\\1", text)
