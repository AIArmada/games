export default async function win({ page }) {
    await page.getByRole('button', { name: '+2' }).press('Enter');
    await page.getByRole('button', { name: '+3' }).click();
    await page.getByText('Exact!', { exact: true }).waitFor();
}
