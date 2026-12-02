import ProcessFieldFrame from "./ProcessFieldFrame";

interface InputFieldProps {

    label: string;

    name: string;

    value: string;

    type?: string;

    placeholder?: string;

    required?: boolean;

    readOnly?: boolean;

    disabled?: boolean;

    onChange?: (
        event: React.ChangeEvent<HTMLInputElement>
    ) => void;

}


function InputField({

    label,

    name,

    value,

    type = "text",

    placeholder,

    required = false,

    readOnly = false,

    disabled = false,

    onChange

}: InputFieldProps) {

    return (

        <ProcessFieldFrame label={label} htmlFor={name} required={required}>


            <input

                id={name}

                type={type}

                name={name}

                value={value}

                placeholder={placeholder}

                required={required}

                readOnly={readOnly}

                disabled={disabled}

                onChange={onChange}

            />

        </ProcessFieldFrame>

    );

}


export default InputField;