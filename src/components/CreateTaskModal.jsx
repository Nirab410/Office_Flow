import TaskFormModal from './TaskFormModal.jsx';

export default function CreateTaskModal({ userId, onHide, onCreated, onCheckList }) {
  return <TaskFormModal userId={userId} onHide={onHide} onSaved={onCreated} onCheckList={onCheckList} />;
}
