/**
 * Browsers without EditContext (Firefox, Safari) make Monaco copy the selection into a hidden textarea for screen readers,
 * and typing over it drops the first character: https://github.com/microsoft/monaco-editor/issues/5228
 * Turning off screen reader support leaves that textarea empty. Remove once Monaco fixes it.
 */
export const firstCharacterFix = "EditContext" in window ? {} : { accessibilitySupport: "off" as const };
