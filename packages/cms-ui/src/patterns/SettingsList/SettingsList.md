# SettingsList

Rows in one frame, split by hairlines, each a `SettingsRow`: what it is on the left, its state or what can be done on the right, and room under the line for a field that opens.

## Use it for

- A plugin's keys and passwords: Saved with a menu to replace or remove, or a button to add one.
- Accounts on other services, and whether each is connected.

## Don't use it for

- Ordinary fields. Put them straight in a `SettingsSection`.
- A long list of records. Use a `Table`.

## Example

```tsx
<SettingsList>
  <SettingsRow icon={KeyRound} label="Webhook signing secret" tip={<InfoTip … />} end={<Tag tone="success">Saved</Tag>} />
  <SettingsRow icon={KeyRound} label="API key" end={<Button size="sm">Add</Button>} />
</SettingsList>
```
