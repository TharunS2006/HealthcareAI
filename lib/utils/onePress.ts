/**
 * For a button whose press takes the patient off a list, or turns it into the
 * button for the next step: a double tap would act on the next patient, or do
 * both steps. Presses while one is being saved, and for a second after, do nothing.
 */
export function onePress(restMs = 1000): (save: () => Promise<unknown>) => void {
    let busy = false;
    return save => {
        if (busy) return;
        busy = true;
        void save().finally(() => setTimeout(() => { busy = false; }, restMs));
    };
}
