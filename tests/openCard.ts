import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** All and This month are tables: tap the party's row, get its card from the popup. */
export async function openCard(party: string) {
  const table = await screen.findByTestId('cheque-table')
  await userEvent.click(within(table).getByText(new RegExp(party)))
  return screen.findByTestId('cheque-widget')
}
