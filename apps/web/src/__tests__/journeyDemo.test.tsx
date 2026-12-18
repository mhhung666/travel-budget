import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JourneyDemo } from '@/components/trips/JourneyDemo';
import { expectNoSeriousAxeViolations } from '@/test/axe';

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: vi.fn() }));
import { useMediaQuery } from '@/hooks/useMediaQuery';

afterEach(cleanup);
it.each([false, true])(
  'isolates the example and hands off only on explicit completion (member %s)',
  async (member) => {
    vi.mocked(useMediaQuery).mockReturnValue(member);
    const onFinish = vi.fn();
    const user = userEvent.setup();
    const click = (id: string) => user.click(screen.getByTestId('demo-' + id));
    render(<JourneyDemo member={member} onFinish={onFinish} />);
    await click('start');
    await click('walk');
    expect(screen.getByTestId('demo-walk')).toHaveAttribute('aria-pressed', 'true');
    await expectNoSeriousAxeViolations(screen.getByRole('dialog'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await click('start');
    expect(screen.getByTestId('demo-metro')).toHaveAttribute('aria-pressed', 'true');
    await click('next');
    expect(screen.getByText('DEMO 0314')).toBeInTheDocument();
    await click('next');
    expect(screen.getByText(/15,900/)).toBeInTheDocument();
    await click('solo');
    expect(screen.getByText(/13,800/)).toBeInTheDocument();
    await click('next');
    expect(screen.getByText(/4,600/)).toBeInTheDocument();
    expect(screen.getByTestId('demo-next')).toHaveTextContent(member ? 'create' : 'register');
    expect(onFinish).not.toHaveBeenCalled();
    await click('next');
    expect(onFinish).toHaveBeenCalledExactlyOnceWith();
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);
