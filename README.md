# ZZZ Build Manager

The static site looks up public Enka showcases and saves builds, equipment and loadouts in your browser by game UID. See the [hosting instructions](ZZZ_Public_Build_Manager_GitHub_Pages/README.md) for GitHub Pages and the Enka proxy.

**Agents** shows one build per character by default. When a showcased build matches an Enka snapshot, the two appear as one entry. Turn on **Show build history** to see distinct older snapshots.

## HoYoLAB imports

Choose **Import HoYoLAB** and select a version 1 `hoyolab_builds.json` export from genshin.py. Review the UID, fetch time, build and Drive Disc counts, potential matches, and transfers before confirming. The app reads the selected file in your browser and saves the normalized data under the export's UID.

The latest HoYoLAB observation becomes the agent's current build until a newer confirmed Enka showcase observation supersedes it. Older snapshots, custom builds, and saved loadouts remain accessible.

## Drive Disc workflows

- **Drive Disc Inventory** shows the latest known disc stats, locks, trash marks and equipped agents. **Equipped · Saved build** identifies discs found by UID in an agent’s latest public Enka build outside the showcase. Live observations and manual unequipped verifications take priority. Competing claims with no reliable timestamp order are flagged as ownership conflicts.
- **Equipped · HoYoLAB** identifies discs observed on agents in a HoYoLAB export, including agents outside the Enka showcase. HoYoLAB disc IDs identify equipment types. The importer compares stats and uses observed placements to match identities and detect transfers. Use **Match needs review** in the inventory to resolve overlapping candidates after checking them in game.
- **Borrowing candidates** defaults to discs verified as unequipped. Enable **Include saved-build discs in borrowing suggestions** to consider inferred assignments and verify them in game before swapping.
- **Import scanner JSON** accepts individual sets or larger ZZZ-Scanner.Next exports. An exact match can reuse a known UID. Identical candidates can be reviewed manually, and separate rows from one scan keep separate identities.
- **Saved Loadouts** keeps the original stats and six slot references. Default names use the agent and the build date when available. Identical loadouts are combined, including any notes and preferred status. **Restore in build editor** creates an editable copy for experimenting with variants.
- **Equipment Conflicts** checks selected agent builds together. Group them by team when planning multiple teams.
- **Swap Checklist** records what to move and where to return the discs. For gear outside the showcase, record its original location after checking in game. Completion marks are separate from Enka observations.
- **Export JSON backup** keeps the account's builds, disc inventory, reservations, ownership, loadouts and checklists. Import merges the backup into its UID.

Run the equipment, scanner and HoYoLAB regression tests with `node --test`.
