"""The only actions and settings accepted across the local trust boundary."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MODES = ("mouse", "browser", "presentation", "media", "reading")
Mode = Literal["mouse", "browser", "presentation", "media", "reading"]
GESTURES = (
    "open_palm", "index_point", "scroll_up", "scroll_down", "swipe_left",
    "swipe_right", "circle", "pinch", "double_pinch", "pinch_hold",
    "three_fingers", "closed_fist", "pinch_in", "pinch_out", "two_hand_zoom",
    "fist_up", "fist_down", "two_finger_swipe_left", "two_finger_swipe_right",
    "thumbs_up", "two_fingers", "five_finger_expansion",
)
ACTIONS = frozenset((
    "activate", "pause", "cursor_move", "scroll", "scroll_horizontal", "previous_page", "next_page",
    "browser_back", "browser_forward", "zoom_in", "zoom_out", "left_click",
    "double_click", "drag_start", "drag_end", "right_click", "volume_up",
    "volume_down", "media_play_pause", "media_previous", "media_next", "confirm",
    "switch_mode", "next_slide", "previous_slide", "start_presentation",
    "pause_presentation", "end_presentation", "switch_window", "set_volume", "set_mute",
))
CUSTOM_ACTIONS = ACTIONS - {"cursor_move", "scroll", "scroll_horizontal", "drag_start", "drag_end", "end_presentation", "set_volume", "set_mute"}
READING_ACTIONS = frozenset(("previous_page", "next_page", "zoom_in", "zoom_out", "scroll", "scroll_horizontal", "confirm", "left_click"))


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
    reading_palm_pause: bool = False
    sensitivity: float = Field(default=1.0, ge=0.2, le=2.0)
    scroll_speed: int = Field(default=3, ge=1, le=10)
    cursor_speed: float = Field(default=1.0, ge=0.5, le=2.0)
    pinch_threshold: float = Field(default=0.3, ge=0.15, le=0.6)
    cooldown_ms: int = Field(default=650, ge=200, le=2000)
    confidence_threshold: float = Field(default=0.7, ge=0.5, le=0.95)
    smoothing: float = Field(default=0.35, ge=0.1, le=0.9)
    enabled_gestures: list[str] = Field(default_factory=lambda: list(GESTURES), max_length=len(GESTURES))
    mappings: dict[str, str] = Field(default_factory=dict, max_length=len(GESTURES))

    @field_validator("enabled_gestures")
    @classmethod
    def known_gestures(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value) or any(item not in GESTURES for item in value):
            raise ValueError("Gestures must be unique known gesture names")
        return value

    @field_validator("mappings")
    @classmethod
    def known_mappings(cls, value: dict[str, str]) -> dict[str, str]:
        if any(key not in GESTURES or action not in CUSTOM_ACTIONS for key, action in value.items()):
            raise ValueError("Mappings must pair known gestures with supported discrete actions")
        return value
