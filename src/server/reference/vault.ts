import type { RouteNotes } from "./describe";

export const vaultNotes = {
    "POST /vault/recovery-kit": {
        tag: "Vault",
        id: "downloadRecoveryKit",
        title: "Download Recovery Kit",
        text: `
            Download a ZIP file with the master keys of one or more encryption profiles and the tools
            to decrypt a backup offline. Several profiles in one kit open the backups of every job that
            uses one of them.

            The ZIP contains:
            - \`master.key\` for one profile, or \`keys/\` with a file per profile and \`keys/keys.json\` naming them
            - \`dbackup-recover.js\` - Node.js recovery tool
            - \`START-Windows.bat\`, \`START-macOS.command\` and \`START-Linux.sh\` - launchers of the tool
            - \`README.txt\` - Usage instructions

            > This is a sensitive operation. An audit log entry is created and each key is marked as
            > being in a kit, so it is a POST.
        `,
        body: {
            ids: "The ids of the encryption profiles the kit holds.",
        },
        answers: {
            200: { text: "ZIP file download", file: "application/zip" },
            400: "The body is no list of ids, or it names no encryption profile",
            404: "One of the encryption profiles does not exist",
        },
    },
} satisfies RouteNotes;
