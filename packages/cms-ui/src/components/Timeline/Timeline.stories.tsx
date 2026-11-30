import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../Button/index.js';
import { Tag } from '../Tag/index.js';
import { Text } from '../Text/index.js';
import { Timeline } from './Timeline.js';

const meta = {
  title: 'Components/Data/Timeline',
  component: Timeline,
  args: {
    label: 'History',
    items: [
      {
        id: '3',
        marker: 'current',
        heading: (
          <>
            <Tag tone="info">Now</Tag>
            <span>2 hours ago by Maya Ellison</span>
          </>
        ),
        children: <Text>Changed Price and Description</Text>,
      },
      {
        id: '2',
        heading: (
          <>
            <Tag tone="success">On the site</Tag>
            <span>Yesterday by Sam Ortiz</span>
          </>
        ),
        children: (
          <>
            <Text>Changed Title</Text>
            <div>
              <Button size="sm" variant="secondary">
                Bring this back
              </Button>
            </div>
          </>
        ),
      },
      { id: '1', heading: <span>Last week by Maya Ellison</span>, children: <Text>First saved</Text> },
    ],
  },
} satisfies Meta<typeof Timeline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const OneMoment: Story = { args: { items: [{ id: '1', marker: 'current', heading: <span>Just now</span>, children: <Text>First saved</Text> }] } };
