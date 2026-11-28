import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function UnionNode({ data = {}, selected }) {
  return (
    <div className="relative flex items-center justify-center" style={{ width: 34, height: 34 }} title={data.label || 'Relationship junction'}>
      <div
        className="rounded-full"
        style={{
          width: 20,
          height: 20,
          background: 'radial-gradient(circle, #bfdbfe, #3b82f6)',
          border: selected ? '2px solid #fff' : '2px solid rgba(255,255,255,.45)',
          boxShadow: '0 0 18px rgba(59,130,246,.65)',
        }}
      />
      <Handle type="target" position={Position.Top} id="top" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Top} id="top" style={{ opacity: 0 }} />
      <Handle type="target" position={Position.Bottom} id="bottom" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Bottom} id="bottom" style={{ opacity: 0 }} />
      <Handle type="target" position={Position.Left} id="left" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Left} id="left" style={{ opacity: 0 }} />
      <Handle type="target" position={Position.Right} id="right" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Right} id="right" style={{ opacity: 0 }} />
    </div>
  );
}

export default memo(UnionNode);
