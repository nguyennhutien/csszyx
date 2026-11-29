import { dynamic } from '@csszyx/dynamic';

/**
 * `group-*` and `peer-*` with the marker and the styled element each static
 * or from `dynamic()`, for `vite-react-group-peer.spec.ts` (TASK-13.76). The
 * production build mangles, so a marker renamed on one side and not on the
 * other leaves its case unstyled. A static case pads 32px, a runtime one
 * 13px, a value the build has no class for.
 */
export function GroupPeerFixture() {
    const runtimeGroup = dynamic({ group: true });
    const runtimePeer = dynamic({ peer: true });
    const groupChild = dynamic({ display: 'block', group: { hover: { p: '[13px]' } } });
    const peerChild = dynamic({ display: 'block', peer: { checked: { p: '[13px]' } } });
    return (
        <div sz={{ display: 'grid', gap: 4, p: 4 }}>
            <div sz={{ group: true }} data-testid="group-static-static">
                <span sz={{ display: 'block', group: { hover: { p: 8 } } }}>x</span>
            </div>
            <div sz={{ group: true }} data-testid="group-static-runtime">
                <span className={groupChild}>x</span>
            </div>
            <div className={runtimeGroup} data-testid="group-runtime-static">
                <span sz={{ display: 'block', group: { hover: { p: 8 } } }}>x</span>
            </div>
            <div className={runtimeGroup} data-testid="group-runtime-runtime">
                <span className={groupChild}>x</span>
            </div>
            <div data-testid="peer-static-static">
                <input type="checkbox" defaultChecked sz={{ peer: true }} />
                <span sz={{ display: 'block', peer: { checked: { p: 8 } } }}>x</span>
            </div>
            <div data-testid="peer-static-runtime">
                <input type="checkbox" defaultChecked sz={{ peer: true }} />
                <span className={peerChild}>x</span>
            </div>
            <div data-testid="peer-runtime-static">
                <input type="checkbox" defaultChecked className={runtimePeer} />
                <span sz={{ display: 'block', peer: { checked: { p: 8 } } }}>x</span>
            </div>
            <div data-testid="peer-runtime-runtime">
                <input type="checkbox" defaultChecked className={runtimePeer} />
                <span className={peerChild}>x</span>
            </div>
        </div>
    );
}

export default GroupPeerFixture;
