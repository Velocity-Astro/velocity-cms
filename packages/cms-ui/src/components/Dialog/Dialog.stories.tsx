import type { Meta, StoryObj } from '@storybook/react-vite';
import { Inbox, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../Button/index.js';
import { DetailList } from '../DetailList/index.js';
import { Group } from '../Group/index.js';
import { Stack } from '../Stack/index.js';
import { TextField } from '../TextField/index.js';
import { Dialog, type DialogProps } from './Dialog.js';

/** A button that opens the dialog, as a screen would use it. */
function Example({ isOpen: startsOpen, ...props }: DialogProps) {
  const [isOpen, setOpen] = useState(startsOpen);
  return (
    <>
      <Button variant="secondary" onPress={() => setOpen(true)}>
        Rename listing
      </Button>
      <Dialog
        {...props}
        isOpen={isOpen}
        onOpenChange={setOpen}
        footer={
          <>
            <Button variant="secondary" onPress={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onPress={() => setOpen(false)}>Rename</Button>
          </>
        }
      />
    </>
  );
}

const meta = {
  title: 'Components/Overlays/Dialog',
  component: Dialog,
  render: (args) => <Example {...args} />,
  args: {
    isOpen: false,
    onOpenChange: () => undefined,
    title: 'Rename listing',
    closeLabel: 'Close',
    children: <TextField label="Title" defaultValue="6214 Lakeshore Drive" />,
  },
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
export const Open: Story = { tags: ['!autodocs', 'overlay'], args: { isOpen: true } };
/** `placement="side"`: a panel down the right edge, for a longer task that still belongs to the page. */
export const SidePanel: Story = { tags: ['!autodocs', 'overlay'], args: { isOpen: true, placement: 'side', title: 'Edit image' } };
export const Small: Story = { tags: ['!autodocs', 'overlay'], args: { isOpen: true, size: 'sm' } };

/**
 * A panel at the side with all it can hold: where it belongs, who it is about and their state, the
 * facts in a list, and a bar of buttons with the one that removes set apart.
 */
export const SidePanelInFull: Story = {
  tags: ['!autodocs', 'overlay'],
  args: {
    isOpen: true,
    placement: 'side',
    kicker: 'Contact us',
    title: 'Tom Okafor',
    description: 'tom@example.com',
    person: { name: 'Tom Okafor' },
    status: { label: 'New', tone: 'info' },
    footerStart: (
      <Button variant="ghostDanger" icon={Trash2}>
        Delete
      </Button>
    ),
    children: (
      <Stack gap={6}>
        <Group title="Details">
          <DetailList
            items={[
              { id: 'received', label: 'Received', value: '2 hours ago', icon: Inbox },
              { id: 'page', label: 'Sent from', value: '/sell/' },
            ]}
          />
        </Group>
        <Group title="What they sent">
          <DetailList layout="stacked" items={[{ id: 'message', label: 'Message', value: 'We would like to list our home.\nCall any time.' }]} />
        </Group>
      </Stack>
    ),
  },
};
