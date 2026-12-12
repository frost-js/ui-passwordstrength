import { expect, test } from '#test';

test.describe('PasswordStrength forms', () => {
    test.describe('reset', () => {
        test.beforeEach(async ({ page }) => {
            await page.clock.install({ time: 0 });
            await page.clock.pauseAt(60000);
            await page.evaluate(() => {
                $.setHtml(document.body, '<form id="form"><div id="field"><input id="password" type="password" value="A1!"></div></form>');
                window.passwordStrengthResetCalls = 0;
                UI.PasswordStrength.init($.findOne('#password'), {
                    scorer: (value) => {
                        window.passwordStrengthResetCalls++;
                        return UI.PasswordStrength.getStrength(value);
                    },
                });
            });
        });

        for (const { initial, current, score, text } of [
            { initial: '', current: 'CorrectHorseBatteryStaple', score: 0, text: 'Very Weak' },
            { initial: 'A1!', current: 'CorrectHorseBatteryStaple', score: 14, text: 'Very Weak' },
            { initial: 'CorrectHorseBatteryStaple', current: 'password', score: 100, text: 'Very Strong' },
        ]) {
            test(`refreshes after resetting to ${initial || 'empty'}`, async ({ page }) => {
                await page.evaluate(({ initial, current }) => {
                    const password = $.findOne('#password');
                    $.setProperty(password, 'defaultValue', initial);
                    $.setValue(password, current);
                    $.triggerEvent(password, 'input');
                    $.findOne('#form').reset();
                }, { initial, current });
                await page.clock.runFor(1);

                await expect(page.locator('#password')).toHaveValue(initial);
                const progressBar = page.locator('.progress-bar');
                await expect(progressBar).toHaveAttribute('aria-valuenow', `${score}`);
                await expect(progressBar).toHaveAttribute('style', `width: ${score}%;`);
                await expect(progressBar).toHaveText(text);
            });
        }

        test('handles an input associated with an external form', async ({ page }) => {
            await page.evaluate(() => {
                $.append(document.body, '<div id="field2"><input id="password2" form="form" value="CorrectHorseBatteryStaple"></div>');
                UI.PasswordStrength.init($.findOne('#password2'));
                $.setValue('#password2', 'password');
                $.triggerEvent('#password2', 'input');
                $.findOne('#form').reset();
            });
            await page.clock.runFor(1);

            await expect(page.locator('#password2')).toHaveValue('CorrectHorseBatteryStaple');
            await expect(page.locator('#field2 .progress-bar')).toHaveAttribute('aria-valuenow', '100');
        });

        test('does not refresh when reset is canceled', async ({ page }) => {
            await page.locator('#password').fill('CorrectHorseBatteryStaple');
            await page.evaluate(() => {
                window.passwordStrengthResetCalls = 0;
                const form = $.findOne('#form');
                form.addEventListener('reset', (event) => event.preventDefault());
                form.reset();
            });
            await page.clock.runFor(1);

            await expect(page.locator('#password')).toHaveValue('CorrectHorseBatteryStaple');
            await expect(page.locator('.progress-bar')).toHaveAttribute('aria-valuenow', '100');
            expect(await page.evaluate(() => window.passwordStrengthResetCalls)).toBe(0);
        });

        test('finishes a reset when a later reset is canceled', async ({ page }) => {
            await page.locator('#password').fill('CorrectHorseBatteryStaple');
            await page.evaluate(() => {
                const form = $.findOne('#form');
                form.reset();
                form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
                form.reset();
            });
            await page.clock.runFor(1);

            await expect(page.locator('#password')).toHaveValue('A1!');
            await expect(page.locator('.progress-bar')).toHaveAttribute('aria-valuenow', '14');
            await expect(page.locator('.progress-bar')).toHaveText('Very Weak');
        });

        test('ignores a pending reset after disposal', async ({ page }) => {
            await page.evaluate(() => {
                window.passwordStrengthResetCalls = 0;
                $.findOne('#form').reset();
                $.getData('#password', 'passwordstrength').dispose();
            });
            await page.clock.runFor(1);

            await expect(page.locator('.progress')).toHaveCount(0);
            expect(await page.evaluate(() => window.passwordStrengthResetCalls)).toBe(0);
        });

        test('keeps other instances subscribed when one is disposed', async ({ page }) => {
            await page.evaluate(() => {
                $.append('#form', '<div id="field2"><input id="password2" value="CorrectHorseBatteryStaple"></div>');
                UI.PasswordStrength.init($.findOne('#password2'));
                $.setValue('#password2', 'password');
                $.triggerEvent('#password2', 'input');
                $.getData('#password', 'passwordstrength').dispose();
                $.findOne('#form').reset();
            });
            await page.clock.runFor(1);

            await expect(page.locator('#field .progress')).toHaveCount(0);
            await expect(page.locator('#password2')).toHaveValue('CorrectHorseBatteryStaple');
            await expect(page.locator('#field2 .progress-bar')).toHaveAttribute('aria-valuenow', '100');
            await expect(page.locator('#field2 .progress-bar')).toHaveText('Very Strong');
        });
    });
});

test.describe('PasswordStrength form ownership', () => {
    for (const placement of ['inside', 'outside']) {
        test(`keeps the value and validity in sync ${placement} the owning form`, async ({ page }) => {
            const instance = await page.evaluateHandle((placement) => {
                $.setHtml(document.body,
                    '<form id="owner"><label for="field">Password</label>' +
                    '<input type="password" id="field" name="password" required>' +
                    '<button type="reset">Reset</button></form>',
                );

                const field = $.findOne('#field');
                if (placement === 'outside') {
                    field.setAttribute('form', 'owner');
                    document.body.append(field);
                }

                return UI.PasswordStrength.init(field);
            }, placement);

            const readState = () => instance.evaluate((control) => {
                const form = $.findOne('#owner');
                return {
                    value: control.getStrength(),
                    submitted: new FormData(form).get('password'),
                    valid: form.checkValidity(),
                };
            });

            const initial = { value: 0, submitted: '', valid: false };
            expect(await readState()).toEqual(initial);

            const password = page.getByLabel('Password');
            await password.click();
            await password.pressSequentially('CorrectHorseBatteryStaple');
            await expect(page.getByText('Very Strong')).toBeVisible();

            await expect.poll(readState).toEqual({ value: 100, submitted: 'CorrectHorseBatteryStaple', valid: true });
            await page.getByRole('button', { name: 'Reset' }).click();
            await expect.poll(readState).toEqual(initial);
        });
    }
});
