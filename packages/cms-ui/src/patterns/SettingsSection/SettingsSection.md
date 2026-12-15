# SettingsSection

One group of a panel of settings, such as a plugin's: a short heading, at most one line under it, and the settings. `SettingsStack` puts the sections of a panel one after another with the same room between them.

## Use it for

- Splitting a plugin's settings into a few named groups: "Search results", "Sharing", "Keys".
- The status of a connection, above the settings that change it.

## Don't use it for

- A paragraph of instructions. Keep the caption to one line and put steps behind an `InfoTip`.
- The sections of an entry's form. Those come from the content type.

## Example

```tsx
<SettingsStack>
  <SettingsSection title="Keys" caption="Sealed when saved, and never shown again.">
    <SettingsList>…</SettingsList>
  </SettingsSection>
</SettingsStack>
```
